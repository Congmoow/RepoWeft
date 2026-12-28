// Usage: node scripts/bench-repoweft.mjs <repo> <repo-relative-file> <known-dependent> [trials]
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const exec = promisify(execFile);
const [rootArg, target, known, trialsArg = '3'] = process.argv.slice(2);
const trials = Number(trialsArg);
if (!rootArg || !target || !known || !Number.isInteger(trials) || trials < 1 || trials > 10) {
  throw new Error(
    'Usage: node scripts/bench-repoweft.mjs <repo> <file> <known-dependent> [1-10 trials]',
  );
}
const root = path.resolve(rootArg);
const cliPath = path.resolve(import.meta.dirname, '../dist/cli.js');
const cache = await mkdtemp(path.join(tmpdir(), 'repoweft-bench-'));
const samples = [];
const limit = 100;
const query = ['dependents', target, '-C', root, '--limit', String(limit)];
const env = { ...process.env, REPOWEFT_CACHE_DIR: cache, REPOWEFT_NO_CACHE: '0' };
async function cli(args, cacheDir) {
  const start = performance.now();
  const { stdout } = await exec(process.execPath, [cliPath, ...args], {
    env: { ...env, REPOWEFT_CACHE_DIR: cacheDir },
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    ms: Math.round(performance.now() - start),
    bytes: Buffer.byteLength(stdout),
    result: JSON.parse(stdout),
  };
}
async function mcp(client) {
  const start = performance.now();
  const output = await client.callTool({
    name: 'repomapper_dependents',
    arguments: { path: target, limit },
  });
  assert.ok(!output.isError);
  const result = output.structuredContent;
  assert.ok(result);
  return {
    ms: Math.round(performance.now() - start),
    bytes: Buffer.byteLength(output.content[0].text),
    result,
  };
}
try {
  for (let i = 0; i < trials; i++) {
    const cacheDir = path.join(cache, String(i));
    const cold = await cli(query, cacheDir);
    const warm = await cli(query, cacheDir);
    const status = await cli(['status', '-C', root], cacheDir);
    assert.equal(status.result.persistence.state, 'hit');
    assert.ok(cold.result.dependents.includes(known), 'known dependent missing');
    assert.equal(cold.result.truncated, false, 'benchmark needs untruncated result');
    assert.deepEqual(warm.result, cold.result);

    const client = new Client({ name: 'repoweft-benchmark', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliPath, 'serve', root, '--mcp'],
    });
    const start = performance.now();
    try {
      await client.connect(transport);
      const first = await mcp(client);
      const firstWithStartupMs = Math.round(performance.now() - start);
      const second = await mcp(client);
      assert.deepEqual(first.result, cold.result);
      assert.deepEqual(second.result, cold.result);
      samples.push({
        cliColdMs: cold.ms,
        cliWarmMs: warm.ms,
        mcpStartupAndFirstMs: firstWithStartupMs,
        mcpWarmMs: second.ms,
        cliBytes: warm.bytes,
        mcpTextBytes: second.bytes,
        dependents: cold.result.count,
        cacheState: status.result.persistence.state,
        indexedFiles: status.result.indexedFiles,
        parity: true,
      });
    } finally {
      await client.close();
    }
  }
  const { stdout: revision } = await exec('git', ['rev-parse', 'HEAD'], { cwd: root });
  console.log(
    JSON.stringify(
      {
        revision: revision.trim(),
        node: process.version,
        platform: process.platform,
        target,
        knownDependent: known,
        samples,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(cache, { recursive: true, force: true });
}
