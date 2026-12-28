<div align="center">

# RepoWeft

<img src="images/skill-banner.svg" alt="RepoWeft Agent Skill: local source files woven into a code graph" width="100%" />

**Understand the codebase before touching the code.**

Skill-first, local-first code intelligence for AI coding agents.

[![CI](https://github.com/Congmoow/RepoWeft/actions/workflows/ci.yml/badge.svg)](https://github.com/Congmoow/RepoWeft/actions/workflows/ci.yml)
![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

English · [简体中文](README-zh-CN.md)

[Quick start](#quick-start) · [Commands](#command-reference) · [Architecture](#architecture) · [Benchmarks](#benchmarks)

</div>

RepoWeft gives coding agents a reusable map of a repository: its entry points, symbols, imports, dependents, and the potential impact of edits. Instead of repeatedly rediscovering the same relationships with broad file searches, agents can retrieve the specific structural context they need and then verify the relevant source.

The **Agent Skill** guides when and how to query, a **CLI** provides bounded, machine-readable results, and a **persistent local index** reuses prior analysis. MCP is optional, not a prerequisite.

## Why RepoWeft?

| Capability | What it gives your agent |
| --- | --- |
| Repository orientation | Tech stack, entry points, scripts, important files, and bounded directory trees. |
| Targeted navigation | Find files and symbols, inspect source locations, and perform scoped literal or regex search. |
| Dependency exploration | Discover direct imports, reverse dependents, hubs, and shortest import paths. |
| Change impact | Explore the potential reach of specified files or Git working-tree changes before editing. |
| Reusable context | Reuse a content-validated index across CLI invocations; batch related queries. |
| Local-first operation | No AI API key, source upload, external analysis service, or vector database required. |

## Quick start

**Requirements:** Node.js 22+ and pnpm 10.

The Skill-first implementation is available on `main`. Build from source until the updated npm package is released:

```bash
git clone https://github.com/Congmoow/RepoWeft.git
cd RepoWeft
pnpm install --frozen-lockfile
pnpm build
npm install -g .
repoweft --help
```

You can also run the built CLI directly with `node /absolute/path/to/RepoWeft/dist/cli.js` instead of installing it globally. The Skill expects `repoweft` (or a compatible `repomapper` alias) on the agent's PATH.

### 1. Install the Agent Skill in your project

Run from the **target repository**, not the RepoWeft source checkout:

```bash
repoweft skill install --target codex --dry-run
repoweft skill install --target codex
```

| Agent | Target | Project-local destination |
| --- | --- | --- |
| Codex | `codex` | `.agents/skills/repo-weft/` |
| Claude Code | `claude` | `.claude/skills/repo-weft/` |
| Cursor | `cursor` | `.cursor/skills/repo-weft/` |
| Other compatible agents | `agents` | `.agents/skills/repo-weft/` |

Reopen the project in your agent if needed. The installer copies the bundled [SKILL.md](skills/repo-weft/SKILL.md) and its command reference only. It does not rewrite `AGENTS.md`, global settings, hooks, or existing MCP configuration. It refuses to overwrite unmanaged or modified Skill files.

To remove the unchanged installed Skill:

```bash
repoweft skill uninstall --target codex
```

### 2. Explore the repository

```bash
repoweft overview --limit 20
repoweft tree src --depth 2 --limit 50
repoweft search Auth --kind symbol --limit 15
repoweft inspect src/auth.ts --limit 20
```

For example, ask your agent:

> Before modifying authentication, locate the implementation, trace its direct dependents, and identify the files I should review or test.

The Skill routes the request to relevant queries and asks the agent to verify source evidence before making changes. For a simple literal lookup, ordinary `rg` or a targeted file read may still be the better choice.

### 3. Check the impact before editing

```bash
repoweft imports src/auth.ts
repoweft dependents src/auth.ts --limit 20
repoweft path src/main.ts src/auth.ts
repoweft impact --path src/auth.ts --depth 2 --limit 40
repoweft impact --changed --depth 2 --limit 40
```

Paths are relative to the selected repository; replace the illustrative filenames above with real paths in your project. Pass `-C /path/to/repo` to query another checkout without changing directories.

## Command reference

Structural queries emit compact JSON on stdout by default. Results can be bounded, and supported lists report totals and truncation so agents can narrow or page their requests.

| Command | Purpose |
| --- | --- |
| `index` / `status` | Build, validate, or inspect the local index. |
| `overview` / `tree` | Discover project metadata and bounded directory structure. |
| `search <pattern>` | Search files, directories, or symbols by keyword/glob. |
| `grep <pattern>` | Search content by literal or regex with optional glob scoping. |
| `inspect <path>` | Inspect symbols, imports, dependents, and available call evidence. |
| `imports <path>` | Find direct outgoing dependencies (fan-out). |
| `dependents <path>` | Find direct incoming dependencies (fan-in). |
| `hubs` | Rank heavily depended-on files. |
| `path <from> <to>` | Trace shortest paths in import direction. |
| `impact --path <path>` | Analyze transitive reverse-dependency impact; repeat `--path` for multiple files or use `--changed`. |
| `batch --input <file>` | Execute up to 20 validated queries using one index. |

Read the full [command contracts](skills/repo-weft/references/commands.md) for parameters, pagination, output shapes, and limitations. Existing diagnostic commands (`scan`, `doctor`, `affected`, `agents`, `init`) remain available via `repoweft --help`.

### Batch related queries

Save the following as `queries.json`:

```json
[
  {"op":"overview","limit":20},
  {"op":"search","pattern":"Auth","kind":"symbol","limit":15},
  {"op":"impact","paths":["src/auth.ts"],"depth":2,"limit":30}
]
```

```bash
repoweft batch --input queries.json
```

This avoids multiple process starts and keeps related operations on a common index snapshot.

## Architecture

```mermaid
flowchart LR
    A[AI coding agent] --> S[Agent Skill]
    S --> C[CLI / JSON]
    A -. optional .-> M[MCP server]
    C --> Q[Shared query layer]
    M --> Q
    Q --> I[Structural index]
    I --> R[Local repository]
    I <--> P[Persistent cache]
```

- **Skill:** intent routing, result limits, freshness checks, and source verification.
- **Query layer:** shared structural operations across the CLI and MCP.
- **Index:** static import relationships for TypeScript/JavaScript, Python and Go, plus lightweight TS/JS symbol and call extraction.
- **Cache:** content hashes, schema and extractor-version validation, incremental reuse and safe rebuilds. CLI persistence is outside the repository by default; the optional MCP server maintains a watched in-memory index.

Inspect the cache with `repoweft status`. Set `REPOWEFT_NO_CACHE=1` to disable persistence or `REPOWEFT_CACHE_DIR` to choose its location.

## Optional MCP integration

Prefer the Skill + CLI for on-demand use. If you already use MCP or want a long-running watched index, the legacy stdio server and tool names remain supported:

```bash
repoweft serve . --mcp
```

For clients using an MCP JSON configuration, specify the intended workspace root:

```json
{
  "mcpServers": {
    "repomapper": {
      "type": "stdio",
      "command": "repoweft",
      "args": ["serve", "/absolute/path/to/repo", "--mcp"]
    }
  }
}
```

The existing `repomapper_*` tools and installation commands are retained for compatibility. Use `repoweft install --print-config codex` to preview a client configuration before making changes; `repoweft install --target codex --yes` installs the MCP entry, while `repoweft uninstall --target codex --yes` removes it.

## Benchmarks

The Skill-first implementation passed **102 automated tests** and verified equivalent CLI/MCP query results in six real-repository benchmark trials:

| Repository | Indexed files | Known direct dependents returned | CLI/MCP parity |
| --- | ---: | ---: | --- |
| [QuestPilot](https://github.com/Congmoow/QuestPilot) | 543 | 21 | 3/3 |
| [UniMart](https://github.com/Congmoow/UniMart) | 235 | 1 | 3/3 |

See the [reproducible validation report](docs/skill-first-validation.md) for exact revisions, raw timings, methodology and limitations. These are transport-level measurements, not a claim of model-token savings or complete semantic accuracy.

## Scope and trust

RepoWeft provides navigation evidence, not an exhaustive semantic graph or proof of runtime behavior. Static import resolution and TS/JS symbol/call extraction are currently heuristic; unsupported languages, dynamic behavior, complex aliases, and ignored files may be missing. Go imports resolve to representative package files rather than individual call targets. Deleted paths may be unresolved in the current graph. Always read the relevant source, configuration, and tests before changing code.

The analyzer runs locally without calling an LLM or uploading source. An agent that consumes its output is governed by that agent's own data handling policies.

## Development

```bash
pnpm install --frozen-lockfile
pnpm dev -- --help
pnpm check
```

The project is written in TypeScript and uses Commander, Zod, tsup, Vitest, ESLint and Changesets. Parser improvements and controlled end-to-end agent evaluation are future work; see the [validation report](docs/skill-first-validation.md#scope-and-next-parser-milestone).

The original npm package name `repo-mapper-cli`, executable `repomapper`, and MCP identifiers remain compatible with the new RepoWeft name.

## License

[MIT](LICENSE) · Built by [Congmoow](https://github.com/Congmoow).
