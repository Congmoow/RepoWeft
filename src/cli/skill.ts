import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { type Command, Option } from 'commander';
import { z } from 'zod';

const targets = {
  codex: '.agents',
  agents: '.agents',
  claude: '.claude',
  cursor: '.cursor',
} as const;
type Target = keyof typeof targets;
const files = ['SKILL.md', 'references/commands.md'] as const;
const manifestName = '.repoweft-install.json';
const manifestSchema = z.object({
  name: z.literal('repo-weft'),
  schema: z.literal(1),
  hashes: z.record(z.string(), z.string()),
});
type Manifest = z.infer<typeof manifestSchema>;
function digest(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}
async function exists(input: string) {
  try {
    return await fs.lstat(input);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
async function safeDirectory(root: string, parts: string[], create: boolean): Promise<string> {
  let current = await fs.realpath(root);
  for (const part of parts) {
    current = path.join(current, part);
    const info = await exists(current);
    if (info && (!info.isDirectory() || info.isSymbolicLink()))
      throw new Error(`Refusing non-directory or symlink: ${current}`);
    if (!info && create) await fs.mkdir(current);
  }
  return current;
}
async function sourceDirectory(): Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    path.resolve(here, '../skills/repo-weft'),
    path.resolve(here, '../../skills/repo-weft'),
  ]) {
    if (await exists(path.join(candidate, 'SKILL.md'))) return candidate;
  }
  throw new Error('Packaged RepoWeft skill is missing.');
}
async function expectedFiles() {
  const root = await sourceDirectory();
  const entries = await Promise.all(
    files.map(async (file) => [file, await fs.readFile(path.join(root, file))] as const),
  );
  const manifest: Manifest = {
    name: 'repo-weft',
    schema: 1,
    hashes: Object.fromEntries(entries.map(([f, b]) => [f, digest(b)])),
  };
  return { entries, manifest };
}
async function readManaged(dest: string): Promise<Manifest> {
  const stat = await exists(dest);
  if (!stat?.isDirectory() || stat.isSymbolicLink())
    throw new Error('Skill destination is not a regular directory.');
  const manifestPath = path.join(dest, manifestName);
  const info = await exists(manifestPath);
  if (!info?.isFile() || info.isSymbolicLink())
    throw new Error('An existing unmanaged skill is present; refusing to overwrite or delete it.');
  const manifest = manifestSchema.parse(JSON.parse(await fs.readFile(manifestPath, 'utf8')));
  // Only the known installer-owned paths are accepted. Extra/modified files are left alone.
  if (Object.keys(manifest.hashes).sort().join('\n') !== [...files].sort().join('\n'))
    throw new Error('Unexpected managed file list; refusing modification.');
  const folderEntries = await fs.readdir(dest);
  if (
    folderEntries.sort().join('\n') !== ['SKILL.md', 'references', manifestName].sort().join('\n')
  )
    throw new Error('Skill directory contains additional user files; refusing modification.');
  const refStat = await exists(path.join(dest, 'references'));
  if (!refStat?.isDirectory() || refStat.isSymbolicLink())
    throw new Error('Skill reference folder is not a regular directory.');
  if ((await fs.readdir(path.join(dest, 'references'))).join('\n') !== 'commands.md')
    throw new Error(
      'Skill reference folder contains additional user files; refusing modification.',
    );
  for (const f of files) {
    const target = path.join(dest, f);
    const fileInfo = await exists(target);
    if (
      !fileInfo?.isFile() ||
      fileInfo.isSymbolicLink() ||
      digest(await fs.readFile(target)) !== manifest.hashes[f]
    )
      throw new Error(`Managed skill has been modified: ${f}; refusing to overwrite or delete it.`);
  }
  return manifest;
}
export async function installSkill(root: string, target: Target, dryRun = false) {
  const parent = await safeDirectory(root, [targets[target], 'skills'], false);
  const dest = path.join(parent, 'repo-weft');
  const source = await expectedFiles();
  if (await exists(dest)) {
    const current = await readManaged(dest);
    if (files.every((f) => current.hashes[f] === source.manifest.hashes[f]))
      return { target, path: dest, status: 'already-installed' };
    // Explicit install command may update only unmodified managed files.
  }
  if (dryRun) return { target, path: dest, status: 'would-install' };
  await safeDirectory(root, [targets[target], 'skills'], true);
  const tmp = path.join(parent, `.repo-weft-${randomUUID()}`);
  const backup = path.join(parent, `.repo-weft-backup-${randomUUID()}`);
  let moved = false;
  try {
    await fs.mkdir(tmp);
    await fs.mkdir(path.join(tmp, 'references'));
    for (const [file, content] of source.entries)
      await fs.writeFile(path.join(tmp, file), content, { flag: 'wx' });
    await fs.writeFile(path.join(tmp, manifestName), JSON.stringify(source.manifest, null, 2), {
      flag: 'wx',
    });
    if (await exists(dest)) {
      await readManaged(dest);
      await fs.rename(dest, backup);
      moved = true;
    }
    await fs.rename(tmp, dest);
    if (moved) await fs.rm(backup, { recursive: true });
  } catch (error) {
    if (moved && !(await exists(dest))) await fs.rename(backup, dest);
    throw error;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
  return { target, path: dest, status: 'installed' };
}
export async function uninstallSkill(root: string, target: Target, dryRun = false) {
  const parent = await safeDirectory(root, [targets[target], 'skills'], false);
  const dest = path.join(parent, 'repo-weft');
  if (!(await exists(dest))) return { target, path: dest, status: 'not-installed' };
  await readManaged(dest);
  if (dryRun) return { target, path: dest, status: 'would-uninstall' };
  // Recheck managed contents and never delete adjacent skills or AGENTS.md.
  await fs.rm(dest, { recursive: true });
  return { target, path: dest, status: 'uninstalled' };
}
export function registerSkillCommands(program: Command) {
  const skill = program
    .command('skill')
    .description('Install or remove the project-scoped RepoWeft Agent Skill');
  for (const name of ['install', 'uninstall'] as const) {
    skill
      .command(name)
      .description(`${name} the managed project-local Skill`)
      .addOption(new Option('--target <agent>').choices(Object.keys(targets)).default('codex'))
      .option('-C, --root <path>', 'Project root', '.')
      .option('--dry-run', 'Preview without writing')
      .action(async (opts) => {
        const target = opts.target as Target;
        const result = await (name === 'install' ? installSkill : uninstallSkill)(
          opts.root,
          target,
          opts.dryRun ?? false,
        );
        process.stdout.write(JSON.stringify(result) + '\n');
      });
  }
}
