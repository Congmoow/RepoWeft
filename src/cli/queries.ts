import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { type Command, InvalidArgumentError, Option } from 'commander';
import { z } from 'zod';
import { ProjectCache } from '../index/project-cache.js';
import { handleContext } from '../query/context.js';
import { handleTree } from '../query/tree.js';
import { handleSearch } from '../query/search.js';
import { handleFileInfo } from '../query/file-info.js';
import { handleGrep } from '../query/grep.js';
import { handleImports, handleDependents } from '../query/imports.js';
import { handleHubs } from '../query/hubs.js';
import { handleImpact } from '../query/impact.js';
import { handlePathBetween } from '../query/path-between.js';
import { handleStatus } from '../query/status.js';

const execFileAsync = promisify(execFile);
const DEFAULT_LIMIT = 80;
const MAX_LIMIT = 500;
const MAX_BATCH = 20;
const MAX_DEPTH = 50;
const MAX_JSON_BYTES = 256_000;
const MAX_BATCH_INPUT_BYTES = 128_000;

const limitSchema = z.number().int().min(1).max(MAX_LIMIT).optional();
const depthSchema = z.number().int().min(1).max(MAX_DEPTH).optional();
const nonempty = z.string().min(1).max(8192);
const querySchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('overview'), limit: limitSchema }),
  z.object({
    op: z.literal('tree'),
    path: nonempty.optional(),
    depth: depthSchema,
    limit: limitSchema,
  }),
  z.object({
    op: z.literal('search'),
    pattern: nonempty,
    kind: z.enum(['file', 'dir', 'symbol', 'all']).optional(),
    limit: limitSchema,
    offset: z.number().int().nonnegative().optional(),
  }),
  z.object({
    op: z.literal('grep'),
    pattern: nonempty,
    regex: z.boolean().optional(),
    glob: nonempty.optional(),
    limit: limitSchema,
  }),
  z.object({ op: z.literal('inspect'), path: nonempty, limit: limitSchema }),
  z.object({
    op: z.literal('imports'),
    path: nonempty,
    limit: limitSchema,
    offset: z.number().int().nonnegative().optional(),
  }),
  z.object({
    op: z.literal('dependents'),
    path: nonempty,
    limit: limitSchema,
    offset: z.number().int().nonnegative().optional(),
  }),
  z.object({ op: z.literal('hubs'), limit: limitSchema }),
  z.object({
    op: z.literal('impact'),
    paths: z.array(nonempty).min(1).max(MAX_LIMIT),
    depth: depthSchema,
    minDepth: depthSchema,
    limit: limitSchema,
  }),
  z.object({
    op: z.literal('path'),
    from: nonempty,
    to: nonempty,
    maxPaths: limitSchema,
    maxDepth: depthSchema,
  }),
  z.object({ op: z.literal('status') }),
  z.object({ op: z.literal('index') }),
]);
export type Query = z.infer<typeof querySchema>;

function bounded<T>(items: T[], limit: number): { values: T[]; total: number; truncated: boolean } {
  return { values: items.slice(0, limit), total: items.length, truncated: items.length > limit };
}
function rootOptions(command: Command): Command {
  return command
    .option('-C, --root <path>', 'Repository root; defaults to current directory', '.')
    .option('--json', 'Machine-readable JSON (the default)');
}
function integer(value: string, max: number, min = 1): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new InvalidArgumentError(`Expected an integer between ${min} and ${max}`);
  }
  return n;
}
const positiveLimit = (value: string): number => integer(value, MAX_LIMIT);
const positiveDepth = (value: string): number => integer(value, MAX_DEPTH);
const offsetArg = (value: string): number => integer(value, Number.MAX_SAFE_INTEGER, 0);

export async function executeQuery(cache: ProjectCache, query: Query): Promise<unknown> {
  const limit = 'limit' in query ? (query.limit ?? DEFAULT_LIMIT) : DEFAULT_LIMIT;
  switch (query.op) {
    case 'index':
    case 'status':
      return handleStatus(cache);
    case 'overview': {
      const data = await handleContext(cache);
      const entryPoints = bounded(data.entryPoints, limit);
      const importantFiles = bounded(data.importantFiles, limit);
      const scripts = bounded(data.scripts, limit);
      return {
        ...data,
        entryPoints: entryPoints.values,
        importantFiles: importantFiles.values,
        scripts: scripts.values,
        totals: {
          entryPoints: entryPoints.total,
          importantFiles: importantFiles.total,
          scripts: scripts.total,
        },
        truncated: entryPoints.truncated || importantFiles.truncated || scripts.truncated,
      };
    }
    case 'tree': {
      const data = await handleTree(cache, { path: query.path, depth: query.depth });
      const lines = bounded(data.tree.split('\n'), limit + 1);
      return {
        ...data,
        tree: lines.values.join('\n'),
        totalEntries: Math.max(0, lines.total - 1),
        truncated: lines.truncated,
      };
    }
    case 'search': {
      const data = await handleSearch(cache, {
        pattern: query.pattern,
        kind: query.kind,
        limit,
        offset: query.offset,
      });
      return data;
    }
    case 'grep':
      return handleGrep(cache, {
        pattern: query.pattern,
        regex: query.regex,
        glob: query.glob,
        limit,
      });
    case 'inspect': {
      const data = await handleFileInfo(cache, { path: query.path });
      const exports = bounded(data.exports, limit);
      const symbols = bounded(data.symbols, limit);
      const imports = bounded(data.imports, limit);
      const importedBy = bounded(data.importedBy, limit);
      const callsEntries = Object.entries(data.callsByExport);
      const callBudget = { remaining: limit };
      let callsTruncated = callsEntries.length > limit;
      const callsByExport = Object.fromEntries(
        callsEntries.slice(0, limit).map(([key, value]) => {
          const calls = bounded(value.calls, callBudget.remaining);
          callBudget.remaining -= calls.values.length;
          const calledBy = bounded(value.calledBy, callBudget.remaining);
          callBudget.remaining -= calledBy.values.length;
          callsTruncated ||= calls.truncated || calledBy.truncated;
          return [
            key,
            {
              calls: calls.values,
              calledBy: calledBy.values,
              totalCalls: calls.total,
              totalCalledBy: calledBy.total,
            },
          ];
        }),
      );
      return {
        ...data,
        exports: exports.values,
        symbols: symbols.values,
        imports: imports.values,
        importedBy: importedBy.values,
        callsByExport,
        totals: {
          exports: exports.total,
          symbols: symbols.total,
          imports: imports.total,
          importedBy: importedBy.total,
          exportedCallGroups: callsEntries.length,
        },
        truncated:
          exports.truncated ||
          symbols.truncated ||
          imports.truncated ||
          importedBy.truncated ||
          callsTruncated,
        evidence: {
          importGraph: 'file-level static resolution',
          callGraph: 'heuristic TS/JS exported calls; missing edges do not prove absence',
        },
      };
    }
    case 'imports':
      return handleImports(cache, { path: query.path, limit, offset: query.offset });
    case 'dependents':
      return handleDependents(cache, { path: query.path, limit, offset: query.offset });
    case 'hubs':
      return handleHubs(cache, { limit });
    case 'impact': {
      const data = await handleImpact(cache, {
        paths: query.paths,
        depth: query.depth,
        minDepth: query.minDepth,
        limit,
      });
      const visible = new Set(data.impacted);
      return {
        ...data,
        levels: Object.fromEntries(
          Object.entries(data.levels).map(([level, files]) => [
            level,
            files.filter((file) => visible.has(file)),
          ]),
        ),
        limitations: [
          'File-level static reverse dependencies only. Missing or deleted roots require prior graph evidence.',
        ],
      };
    }
    case 'path':
      // Public CLI path is dependency direction (source imports target), same operation as MCP.
      return handlePathBetween(cache, {
        from: query.from,
        to: query.to,
        maxPaths: query.maxPaths,
        maxDepth: query.maxDepth,
      });
  }
}

function printResult(data: unknown): void {
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > MAX_JSON_BYTES) {
    throw new Error(
      'Result exceeds output budget; narrow the scope or reduce --limit. No partial JSON emitted.',
    );
  }
  process.stdout.write(json + '\n');
}

async function fromCache(
  root: string,
  run: (cache: ProjectCache) => Promise<unknown>,
): Promise<void> {
  const cache = new ProjectCache(path.resolve(root), {
    watch: false,
    persistent: process.env.REPOWEFT_NO_CACHE !== '1',
  });
  try {
    printResult(await run(cache));
  } finally {
    await cache.close();
  }
}

async function queryAction(root: string, raw: unknown): Promise<void> {
  const query = querySchema.parse(raw);
  await fromCache(root, (cache) => executeQuery(cache, query));
}

/** Untracked, staged and unstaged paths; NUL framing preserves punctuation. Deleted roots remain
 * missing and are reported rather than fabricated from the current graph. */
export async function readChangedPaths(root: string): Promise<string[]> {
  const options = { cwd: path.resolve(root), windowsHide: true, maxBuffer: 8 * 1024 * 1024 };
  const prefixResult = await execFileAsync('git', ['rev-parse', '--show-prefix'], options);
  const prefix = prefixResult.stdout.replace(/\r?\n$/, '');
  const { stdout } = await execFileAsync(
    'git',
    ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--', '.'],
    options,
  );
  return [
    ...new Set(
      stdout
        .split('\0')
        .filter(Boolean)
        .map((entry) => entry.slice(3))
        .filter((entry) => entry.startsWith(prefix))
        .map((entry) => entry.slice(prefix.length)),
    ),
  ].sort();
}

export function registerQueryCommands(program: Command): void {
  const add = (name: string, description: string) =>
    rootOptions(program.command(name).description(description));
  for (const op of ['index', 'status'] as const) {
    add(op, op === 'index' ? 'Build or validate the local code index' : 'Show index status').action(
      async (opts) => queryAction(opts.root, { op }),
    );
  }
  add('overview', 'Project context and entry points')
    .option('--limit <n>', 'Maximum items per list', positiveLimit)
    .action(async (opts) => queryAction(opts.root, { op: 'overview', limit: opts.limit }));
  add('tree', 'Bounded repository tree')
    .argument('[path]', 'Relative path', '.')
    .option('--depth <n>', 'Tree depth', positiveDepth)
    .option('--limit <n>', 'Maximum entries', positiveLimit)
    .action(async (file, opts) =>
      queryAction(opts.root, { op: 'tree', path: file, depth: opts.depth, limit: opts.limit }),
    );
  add('search', 'Search files, directories or symbols')
    .argument('<pattern>')
    .addOption(new Option('--kind <kind>').choices(['file', 'dir', 'symbol', 'all']))
    .option('--limit <n>', 'Maximum results', positiveLimit)
    .option('--offset <n>', 'Results to skip', offsetArg)
    .action(async (pattern, opts) =>
      queryAction(opts.root, {
        op: 'search',
        pattern,
        kind: opts.kind,
        limit: opts.limit,
        offset: opts.offset,
      }),
    );
  add('grep', 'Search scoped file content')
    .argument('<pattern>')
    .option('--regex')
    .option('--glob <pattern>')
    .option('--limit <n>', 'Maximum matches', positiveLimit)
    .action(async (pattern, opts) =>
      queryAction(opts.root, {
        op: 'grep',
        pattern,
        regex: opts.regex,
        glob: opts.glob,
        limit: opts.limit,
      }),
    );
  add('inspect', 'File symbols, imports, dependents and call evidence')
    .argument('<path>')
    .option('--limit <n>', 'Maximum items per list', positiveLimit)
    .action(async (file, opts) =>
      queryAction(opts.root, { op: 'inspect', path: file, limit: opts.limit }),
    );
  for (const op of ['imports', 'dependents'] as const) {
    add(op, op === 'imports' ? 'Direct outgoing dependencies' : 'Direct incoming dependencies')
      .argument('<path>')
      .option('--limit <n>', 'Maximum results', positiveLimit)
      .option('--offset <n>', 'Results to skip', offsetArg)
      .action(async (file, opts) =>
        queryAction(opts.root, { op, path: file, limit: opts.limit, offset: opts.offset }),
      );
  }
  add('hubs', 'Find most depended-on files')
    .option('--limit <n>', 'Maximum hubs', positiveLimit)
    .action(async (opts) => queryAction(opts.root, { op: 'hubs', limit: opts.limit }));
  add('impact', 'Analyze file-level reverse dependency impact')
    .option(
      '--path <path>',
      'Changed path, repeat for multiple',
      (file: string, prior: string[]) => [...prior, file],
      [],
    )
    .option('--changed', 'Use staged, unstaged and untracked paths')
    .option('--depth <n>', 'Traversal depth', positiveDepth)
    .option('--min-depth <n>', 'Minimum returned depth', positiveDepth)
    .option('--limit <n>', 'Maximum results', positiveLimit)
    .action(async (opts) => {
      if (opts.changed && opts.path.length)
        throw new Error('Use either --changed or --path, not both.');
      const paths = opts.changed ? await readChangedPaths(opts.root) : opts.path;
      if (paths.length === 0 && opts.changed) {
        printResult({
          roots: [],
          impacted: [],
          totalImpacted: 0,
          truncated: false,
          missingRoots: [],
          warnings: ['No changed paths found.'],
        });
        return;
      }
      await queryAction(opts.root, {
        op: 'impact',
        paths,
        depth: opts.depth,
        minDepth: opts.minDepth,
        limit: opts.limit,
      });
    });
  add('path', 'Shortest import path between files')
    .argument('<from>')
    .argument('<to>')
    .option('--max-paths <n>', 'Maximum paths', positiveLimit)
    .option('--max-depth <n>', 'Maximum depth', positiveDepth)
    .action(async (from, to, opts) =>
      queryAction(opts.root, {
        op: 'path',
        from,
        to,
        maxPaths: opts.maxPaths,
        maxDepth: opts.maxDepth,
      }),
    );
  add('batch', 'Run multiple read-only queries against one index')
    .requiredOption('--input <file>', 'JSON array of queries')
    .action(async (opts) => {
      const info = await fs.stat(opts.input);
      if (info.size > MAX_BATCH_INPUT_BYTES) throw new Error('Batch input exceeds limit.');
      const raw: unknown = JSON.parse(await fs.readFile(opts.input, 'utf8'));
      const queries = z.array(querySchema).min(1).max(MAX_BATCH).parse(raw);
      await fromCache(opts.root, async (cache) => {
        const results = [];
        for (const query of queries)
          results.push({ op: query.op, result: await executeQuery(cache, query) });
        return { results };
      });
    });
}
