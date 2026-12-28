---
name: repo-weft
description: Navigate an unfamiliar or multi-module codebase, find symbols and file relationships, trace import paths, or assess the impact of a cross-file change using RepoWeft's local structural index. Use when understanding dependencies or repeated structural exploration adds value; use ordinary rg or file reads for isolated literal searches and small, obvious edits.
---

# RepoWeft

Use the deterministic local code index for targeted repository navigation. It is not an authority on program behavior, an exhaustive code graph, or a substitute for reading the source before editing.

## Route by intent

- Get oriented in a new repository: `repoweft overview --json`, then a bounded `repoweft tree src --depth 2` if needed.
- Locate a definition or file: `repoweft search "<name>" --kind symbol --limit 20` or use `--kind file`. Inspect the promising file with `repoweft inspect <relative-path> --limit 30`.
- Understand a dependency: `repoweft imports <path>`, `repoweft dependents <path>` or `repoweft path <source> <dependency>`. A path follows import direction, not execution flow.
- Before a cross-file edit: `repoweft impact --path <relative-file> --depth 2 --limit 40`. Repeat `--path` for multiple files; use `--changed` only when the intended scope is the actual Git working tree. Deleted files may have no recoverable incoming edges in the current graph.
- For several related queries, use a single batch per repository if that reduces repeated process startup. Read [command contracts](references/commands.md) for the JSON shape and boundaries.

Run from the intended repository root, or pass `-C <root>` to each command. Prefer the installed `repoweft` executable; the backwards-compatible `repomapper` alias can run the same commands in releases that support them. If neither is available, explain that the tool is missing and use ordinary repository inspection rather than automatically downloading or installing anything.

## Trust and freshness

- A first command can build an index; subsequent invocations validate a local cache against the current files. Use `repoweft status` to inspect its state. If persistence fails, the query can still run with a fresh in-memory index. If an index reports instability, repeat after the files stop changing.
- Treat returned paths and line numbers as navigation evidence. Verify the relevant source, tests, and build configuration before a change. If results are truncated, narrow the query or page rather than assuming the listed results are exhaustive.
- Static file imports cover TS/JS, Python, and Go within supported resolution patterns. Export/symbol and call-site coverage is currently heuristic for TS/JS; missing edges do not prove absence. Runtime dispatch, reflection, dynamic imports, aliases and unsupported languages may be incomplete.
- Queries are local and read-only with respect to project source. Do not automatically modify agent settings, AGENTS.md, Git hooks, or install external tools. Do not read excluded secrets or outside the selected repository.
