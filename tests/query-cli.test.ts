import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, test } from 'vitest';
import { ProjectCache } from '../src/index/project-cache.js';
import { handleImpact } from '../src/query/impact.js';
import { readChangedPaths } from '../src/cli/queries.js';

const exec = promisify(execFile);
const fixture = path.resolve('tests/fixtures/mcp-project');
const roots: string[] = [];
async function cli(...args: string[]): Promise<unknown> {
  const { stdout } = await exec(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args]);
  return JSON.parse(stdout) as unknown;
}
async function temp(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'repoweft-query-'));
  roots.push(root);
  return root;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});
describe('shared query CLI', () => {
  test('explicit impact uses the same graph and preserves total/truncation', async () => {
    const cache = new ProjectCache(fixture, { watch: false });
    try {
      const old = await handleImpact(cache, { paths: ['src/utils.ts'], limit: 1 });
      const result = await cli(
        'impact',
        '--root',
        fixture,
        '--path',
        'src/utils.ts',
        '--limit',
        '1',
        '--json',
      );
      expect(result).toMatchObject({
        roots: old.roots,
        impacted: old.impacted,
        totalImpacted: 2,
        truncated: true,
        levelTotals: old.levelTotals,
      });
    } finally {
      await cache.close();
    }
  });
  test('unusual paths and missing roots are explicit', async () => {
    const root = await temp();
    await fs.writeFile(path.join(root, 'a,b.ts'), 'export const x = 1;');
    await fs.writeFile(
      path.join(root, 'consumer.ts'),
      "import { x } from './a,b.js'; console.log(x)",
    );
    const result = await cli('impact', '-C', root, '--path', 'a,b.ts', '--path', 'missing.ts');
    expect(result).toMatchObject({
      roots: ['a,b.ts', 'missing.ts'],
      missingRoots: ['missing.ts'],
      impacted: ['consumer.ts'],
    });
  });
  test('search pagination and inspect return bounded results', async () => {
    const result = await cli(
      'search',
      '--root',
      fixture,
      'src',
      '--kind',
      'file',
      '--limit',
      '1',
      '--offset',
      '1',
    );
    expect(result).toMatchObject({ matches: [expect.any(Object)], offset: 1, truncated: true });
    expect(await cli('inspect', '--root', fixture, 'src/utils.ts', '--limit', '1')).toMatchObject({
      exists: true,
      path: 'src/utils.ts',
      evidence: expect.any(Object),
    });
  });
  test('batch runs ordered queries with one index and validates operations', async () => {
    const root = await temp();
    const input = path.join(root, 'batch.json');
    await fs.writeFile(
      input,
      JSON.stringify([{ op: 'status' }, { op: 'impact', paths: ['src/utils.ts'], limit: 1 }]),
    );
    expect(await cli('batch', '-C', fixture, '--input', input)).toMatchObject({
      results: [
        { op: 'status', result: { indexedFiles: expect.any(Number) } },
        { op: 'impact', result: { totalImpacted: 2 } },
      ],
    });
    await fs.writeFile(input, JSON.stringify([{ op: 'not-a-query' }]));
    await expect(cli('batch', '-C', fixture, '--input', input)).rejects.toMatchObject({ code: 1 });
  });
  test('changed paths include staged, unstaged, untracked and deleted names', async () => {
    const root = await temp();
    const git = (...args: string[]) => exec('git', args, { cwd: root });
    await git('init', '--quiet');
    await git('config', 'user.email', 'test@example.invalid');
    await git('config', 'user.name', 'Fixture');
    for (const file of ['old.ts', 'modify.ts', 'stage.ts'])
      await fs.writeFile(path.join(root, file), 'old');
    await git('add', '.');
    await git('commit', '-qm', 'fixture');
    await fs.rm(path.join(root, 'old.ts'));
    await fs.writeFile(path.join(root, 'modify.ts'), 'new');
    await fs.writeFile(path.join(root, 'stage.ts'), 'new');
    await git('add', 'stage.ts');
    await fs.writeFile(path.join(root, 'new,file.ts'), 'new');
    expect(await readChangedPaths(root)).toEqual([
      'modify.ts',
      'new,file.ts',
      'old.ts',
      'stage.ts',
    ]);
    await fs.mkdir(path.join(root, 'nested'));
    await fs.writeFile(path.join(root, 'nested', '新文件.ts'), 'new');
    expect(await readChangedPaths(path.join(root, 'nested'))).toEqual(['新文件.ts']);
  });
});
