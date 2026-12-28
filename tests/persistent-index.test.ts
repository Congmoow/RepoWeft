import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, test } from 'vitest';
import { ProjectCache } from '../src/index/project-cache.js';
import { handleImports, handleDependents } from '../src/query/imports.js';
import { handleFileInfo } from '../src/query/file-info.js';

const roots: string[] = [];
async function workspace() {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'repoweft-persist-'));
  roots.push(parent);
  const root = path.join(parent, 'repo');
  const disk = path.join(parent, 'cache');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'a.ts'), 'export function a() { return 1 }');
  await fs.writeFile(
    path.join(root, 'b.ts'),
    "import { a } from './a.js';\nexport function b(){return a()}",
  );
  return { root, disk };
}
async function snapshot(root: string, disk: string) {
  const cache = new ProjectCache(root, { watch: false, persistent: true, cacheDir: disk });
  await cache.ensureReady();
  return cache;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});
describe('disk index', () => {
  test('cold, warm, same-size changed content, added and deleted paths', async () => {
    const { root, disk } = await workspace();
    let c = await snapshot(root, disk);
    expect(c.getStatus().persistence?.state).toBe('miss');
    await c.close();
    c = await snapshot(root, disk);
    expect(c.getStatus().persistence?.state).toBe('hit');
    expect((await handleDependents(c, { path: 'a.ts' })).dependents).toEqual(['b.ts']);
    await c.close();
    const file = path.join(root, 'a.ts');
    const old = await fs.stat(file);
    await fs.writeFile(file, 'export function x() { return 1 }');
    await fs.utimes(file, old.atime, old.mtime);
    c = await snapshot(root, disk);
    expect(c.getStatus().persistence).toMatchObject({ state: 'incremental', changedFiles: 1 });
    expect((await handleFileInfo(c, { path: 'a.ts' })).exports).toContainEqual(
      expect.objectContaining({ name: 'x' }),
    );
    expect(c.getCallGraph().edges).toEqual([]);
    await c.close();
    await fs.rename(path.join(root, 'a.ts'), path.join(root, 'c.ts'));
    c = await snapshot(root, disk);
    expect(c.getStatus().persistence?.state).toBe('rebuild');
    expect((await handleImports(c, { path: 'b.ts' })).imports).toEqual([]);
    expect((await handleFileInfo(c, { path: 'a.ts' })).exists).toBe(false);
    await c.close();
  });
  test('corrupt or unwritable cache degrades to a fresh index', async () => {
    const { root, disk } = await workspace();
    let c = await snapshot(root, disk);
    const cachePath = c.getStatus().persistence?.path;
    expect(cachePath).toBeTruthy();
    await c.close();
    await fs.writeFile(cachePath!, '{corrupt');
    c = await snapshot(root, disk);
    expect(c.getStatus().persistence?.state).toBe('miss');
    expect((await handleDependents(c, { path: 'a.ts' })).dependents).toEqual(['b.ts']);
    await c.close();
    const file = path.join(root, 'not-a-directory');
    await fs.writeFile(file, 'x');
    c = await snapshot(root, file);
    expect(c.getStatus().persistence?.state).toBe('unavailable');
    expect((await handleDependents(c, { path: 'a.ts' })).dependents).toEqual(['b.ts']);
    await c.close();
  });
  test('different worktrees cannot reuse another root index; cache stores no full source', async () => {
    const { root, disk } = await workspace();
    const c = await snapshot(root, disk);
    expect(c.getStatus().persistence?.path).toBeTruthy();
    const data = await fs.readFile(c.getStatus().persistence!.path!, 'utf8');
    expect(data).not.toContain('return a()');
    await c.close();
    const other = path.join(path.dirname(root), 'other');
    await fs.cp(root, other, { recursive: true });
    const d = await snapshot(other, disk);
    expect(d.getStatus().persistence?.state).toBe('miss');
    expect(d.getStatus().persistence?.path).not.toBe(c.getStatus().persistence?.path);
    await d.close();
  });
});
