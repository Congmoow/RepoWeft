import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { z } from 'zod';
import type { ScanResult, RepoMapperConfig } from '../types/index.js';
import { scanRepository } from '../core/scanner.js';
import {
  buildImportGraph,
  buildImportGraphFromEdges,
  extractImportEdgesForFile,
  isImportGraphFile,
} from '../core/import-graph.js';
import { buildCallGraph, buildCallGraphFromEdges } from '../core/call-graph.js';
import { extractSymbols, extractSymbolsForFile, isSymbolFile } from '../core/symbols.js';

const INDEX_SCHEMA = 1;
// This version must change whenever extraction or resolution semantics change.
const EXTRACTOR_VERSION = 'repoweft-structural-2';
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const symbol = z.object({
  name: z.string(),
  kind: z.enum(['function', 'class', 'interface', 'type', 'const', 'enum', 'variable', 'method']),
  isDefault: z.boolean(),
  line: z.number().int().positive().optional(),
  container: z.string().optional(),
  exported: z.boolean().optional(),
});
const ref = z.object({ file: z.string(), symbol: z.string() });
const snapshotSchema = z.object({
  schema: z.literal(INDEX_SCHEMA),
  extractor: z.literal(EXTRACTOR_VERSION),
  root: z.string(),
  configKey: z.string(),
  files: z.array(z.string()),
  fingerprints: z.record(z.string(), z.string()),
  imports: z.array(z.object({ from: z.string(), to: z.string(), specifiers: z.array(z.string()) })),
  symbols: z.array(
    z.object({ file: z.string(), exports: z.array(symbol), symbols: z.array(symbol) }),
  ),
  calls: z.array(z.object({ from: ref, to: ref, line: z.number().int().positive().optional() })),
  indexedAt: z.number(),
});
type Snapshot = z.infer<typeof snapshotSchema>;
export type PersistenceState =
  | 'disabled'
  | 'miss'
  | 'hit'
  | 'incremental'
  | 'rebuild'
  | 'unavailable'
  | 'unstable';

export interface PersistentIndexInfo {
  state: PersistenceState;
  changedFiles: number;
  reusedFiles: number;
  path?: string | undefined;
  warning?: string | undefined;
}
export function cacheDirectory(): string {
  return (
    process.env.REPOWEFT_CACHE_DIR ??
    (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'RepoWeft', 'Cache')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Caches', 'RepoWeft')
        : path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'repoweft'))
  );
}
function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
function cacheFile(root: string, directory: string): string {
  return path.join(directory, hash(root), 'index.json');
}
function equalList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
function isStructural(file: string): boolean {
  return isImportGraphFile(file) || isSymbolFile(file);
}
export function resolutionInput(file: string): boolean {
  return /(^|\/)(go\.mod|go\.work|tsconfig[^/]*\.json|jsconfig[^/]*\.json|package\.json|pyproject\.toml|setup\.cfg|repomapper\.config\.json|\.gitignore)$/.test(
    file,
  );
}
async function fingerprint(root: string, file: string): Promise<string> {
  const absolute = path.join(root, file);
  const stat = await fs.lstat(absolute);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error(`Index input changed or is not a regular file: ${file}`);
  const h = createHash('sha256');
  for await (const chunk of createReadStream(absolute)) h.update(chunk);
  return h.digest('hex');
}
async function fingerprints(root: string, scan: ScanResult): Promise<Record<string, string>> {
  const files = scan.files.filter((file) => isStructural(file) || resolutionInput(file));
  const pairs: [string, string][] = [];
  for (let i = 0; i < files.length; i += 16) {
    pairs.push(
      ...(await Promise.all(
        files
          .slice(i, i + 16)
          .map(async (file) => [file, await fingerprint(root, file)] as [string, string]),
      )),
    );
  }
  return Object.fromEntries(pairs);
}
async function load(cachePath: string, root: string): Promise<Snapshot | undefined> {
  try {
    const info = await fs.lstat(cachePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_CACHE_BYTES) return undefined;
    const result = snapshotSchema.safeParse(JSON.parse(await fs.readFile(cachePath, 'utf8')));
    if (!result.success || result.data.root !== root) return undefined;
    const s = result.data;
    const files = new Set(s.files);
    if (
      s.imports.some((e) => !files.has(e.from) || !files.has(e.to)) ||
      s.symbols.some((x) => !files.has(x.file)) ||
      s.calls.some((e) => !files.has(e.from.file) || !files.has(e.to.file))
    )
      return undefined;
    return s;
  } catch {
    return undefined;
  }
}
async function save(cachePath: string, value: Snapshot): Promise<void> {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MAX_CACHE_BYTES) throw new Error('Cache exceeds storage budget');
  await fs.mkdir(path.dirname(cachePath), { recursive: true, mode: 0o700 });
  const temporary = path.join(path.dirname(cachePath), `index-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, json, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, cachePath);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function loadOrBuildIndex(
  root: string,
  config: RepoMapperConfig,
  scan: ScanResult,
  directory: string,
  force = false,
) {
  const canonical = await fs.realpath(root);
  const target = cacheFile(canonical, directory);
  const info: PersistentIndexInfo = {
    state: 'miss',
    changedFiles: 0,
    reusedFiles: 0,
    path: target,
  };
  let before: Record<string, string>;
  try {
    before = await fingerprints(root, scan);
  } catch {
    const importGraph = await buildImportGraph(root, scan);
    const symbols = await extractSymbols(root, scan);
    return {
      importGraph,
      symbols,
      callGraph: await buildCallGraph(root, scan, importGraph, symbols),
      info: {
        ...info,
        state: 'unstable' as const,
        warning: 'File set changed while fingerprinting; result was not cached.',
      },
    };
  }
  const configKey = hash(JSON.stringify(config));
  const previous = force ? undefined : await load(target, canonical);
  const compatible =
    previous !== undefined &&
    previous.configKey === configKey &&
    equalList(previous.files, scan.files);
  const changed = Object.keys(before).filter(
    (file) => previous?.fingerprints[file] !== before[file],
  );
  info.changedFiles = changed.length;
  const changedSet = new Set(changed);
  const rebuild = !compatible || changed.some(resolutionInput);
  let importGraph, symbols, callGraph;
  if (compatible && previous && changed.length === 0) {
    importGraph = buildImportGraphFromEdges(previous.imports);
    symbols = previous.symbols;
    callGraph = buildCallGraphFromEdges(previous.calls);
    info.state = 'hit';
    info.reusedFiles = Object.keys(before).length;
  } else if (!rebuild && previous) {
    const edges = previous.imports.filter((e) => !changedSet.has(e.from));
    for (const file of changed) edges.push(...(await extractImportEdgesForFile(root, file, scan)));
    importGraph = buildImportGraphFromEdges(edges);
    symbols = previous.symbols.filter((e) => !changedSet.has(e.file));
    for (const file of changed) {
      const updated = await extractSymbolsForFile(root, file);
      if (updated) symbols.push(updated);
    }
    symbols.sort((a, b) => a.file.localeCompare(b.file));
    // A declaration change can alter callers in unchanged files. Recompute the call graph.
    callGraph = await buildCallGraph(root, scan, importGraph, symbols);
    info.state = 'incremental';
    info.reusedFiles = Object.keys(before).length - changed.length;
  } else {
    importGraph = await buildImportGraph(root, scan);
    symbols = await extractSymbols(root, scan);
    callGraph = await buildCallGraph(root, scan, importGraph, symbols);
    info.state = previous ? 'rebuild' : 'miss';
  }
  if (info.state !== 'hit') {
    try {
      const latestScan = await scanRepository(root, config);
      const after = await fingerprints(root, latestScan);
      if (
        !equalList(latestScan.files, scan.files) ||
        JSON.stringify(after) !== JSON.stringify(before)
      ) {
        info.state = 'unstable';
        info.warning = 'Files changed while building the index; result was not cached.';
      } else
        await save(target, {
          schema: INDEX_SCHEMA,
          extractor: EXTRACTOR_VERSION,
          root: canonical,
          configKey,
          files: scan.files,
          fingerprints: before,
          imports: importGraph.edges,
          symbols,
          calls: callGraph.edges,
          indexedAt: Date.now(),
        });
    } catch {
      info.state = 'unavailable';
      info.warning = 'Could not save the local index; queries still work without persistence.';
    }
  }
  return { importGraph, symbols, callGraph, info };
}
