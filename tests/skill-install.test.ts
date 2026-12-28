import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, test } from 'vitest';
import { installSkill, uninstallSkill } from '../src/cli/skill.js';
const exec = promisify(execFile);
const roots: string[] = [];
async function root() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repoweft-skill-'));
  roots.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
describe('project-scoped Agent Skill', () => {
  test('installs on Codex, Claude and Cursor without touching AGENTS.md', async () => {
    const dir = await root();
    await fs.writeFile(path.join(dir, 'AGENTS.md'), 'keep my guidance');
    for (const [target, folder] of [
      ['codex', '.agents'],
      ['claude', '.claude'],
      ['cursor', '.cursor'],
    ] as const) {
      const r = await installSkill(dir, target);
      expect(r.status).toBe('installed');
      expect(r.path).toBe(path.join(dir, folder, 'skills', 'repo-weft'));
      expect(await fs.readFile(path.join(r.path, 'SKILL.md'), 'utf8')).toMatch(
        /^---\nname: repo-weft\n/,
      );
      expect(await fs.readFile(path.join(r.path, 'references', 'commands.md'), 'utf8')).toContain(
        'repoweft impact',
      );
      expect((await installSkill(dir, target)).status).toBe('already-installed');
    }
    expect(await fs.readFile(path.join(dir, 'AGENTS.md'), 'utf8')).toBe('keep my guidance');
    expect((await uninstallSkill(dir, 'codex')).status).toBe('uninstalled');
    expect((await uninstallSkill(dir, 'codex')).status).toBe('not-installed');
    expect(
      await fs.readFile(path.join(dir, '.claude', 'skills', 'repo-weft', 'SKILL.md'), 'utf8'),
    ).toContain('RepoWeft');
  });
  test('dry run does not write, unmanaged and user-edited files are protected', async () => {
    const dir = await root();
    expect((await installSkill(dir, 'codex', true)).status).toBe('would-install');
    expect(await fs.readdir(dir)).toEqual([]);
    const destination = (await installSkill(dir, 'codex')).path;
    await fs.appendFile(path.join(destination, 'SKILL.md'), '\nUser note');
    await expect(installSkill(dir, 'codex')).rejects.toThrow('modified');
    await expect(uninstallSkill(dir, 'codex')).rejects.toThrow('modified');
    expect(await fs.readFile(path.join(destination, 'SKILL.md'), 'utf8')).toContain('User note');
    const unmanaged = path.join(dir, '.cursor', 'skills', 'repo-weft');
    await fs.mkdir(unmanaged, { recursive: true });
    await fs.writeFile(path.join(unmanaged, 'SKILL.md'), 'custom');
    await expect(installSkill(dir, 'cursor')).rejects.toThrow('unmanaged');
    expect(await fs.readFile(path.join(unmanaged, 'SKILL.md'), 'utf8')).toBe('custom');
  });
  test.skipIf(process.platform === 'win32')(
    'symlinked agent directory is not followed',
    async () => {
      const dir = await root();
      const outside = await root();
      await fs.symlink(outside, path.join(dir, '.agents'), 'dir');
      await expect(installSkill(dir, 'codex')).rejects.toThrow('symlink');
      expect(await fs.readdir(outside)).toEqual([]);
    },
  );
  test('CLI command through source entry point', async () => {
    const dir = await root();
    const { stdout } = await exec(process.execPath, [
      '--import',
      'tsx',
      'src/cli.ts',
      'skill',
      'install',
      '--target',
      'codex',
      '-C',
      dir,
      '--dry-run',
    ]);
    expect(JSON.parse(stdout)).toMatchObject({ target: 'codex', status: 'would-install' });
    expect(await fs.readdir(dir)).toEqual([]);
  });
});
