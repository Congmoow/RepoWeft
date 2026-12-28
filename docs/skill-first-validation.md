# RepoWeft Skill-first validation

## Architecture and compatibility

The Skill provides routing and source-verification guidance, not a second implementation of the analyzer. Both CLI and the optional legacy MCP server call the same query layer and structural index. CLI processes use a versioned, local content-validated cache; MCP keeps a watched in-memory index. Batch mode shares one index for several queries. No AI service is called by RepoWeft itself.

Graphify's graph-first agent workflow is an architectural reference for progressive exploration and persistent analysis. RepoWeft retains its own implementation, package, and local-first scope; no Graphify source is incorporated.

- Existing `repo-mapper-cli` package and `repomapper` executable remain valid. The same package now provides `repoweft`. Legacy MCP tool names are preserved.
- Project-scoped `repo-weft` skill installation supports Codex, Claude, Cursor and generic agents; it is not an automatic global settings change.
- All 102 tests pass, including the existing MCP transport, shared query parity, bounded output, path handling, cache invalidation, and safe install/uninstall.
- Real UniMart testing exposed missing nested Go module resolution; the resolver now maps package representatives from all scanned local modules. A regression fixture covers cross-module imports. MCP refresh now also recomputes caller relationships when an export changes, avoiding stale edges.

## Reproducible transport benchmark

Build first, then run from this repository:

```sh
pnpm build
node scripts/bench-repoweft.mjs /path/to/QuestPilot apps/desktop/src/api/queryKeys.ts apps/desktop/src/entities/banks/useBanks.ts 3
node scripts/bench-repoweft.mjs /path/to/UniMart api/internal/service/order.go api/internal/handler/order.go 3
```

Use clean checkouts at the revisions below. Each sample creates a fresh external cache, queries the same file via a cold CLI process and a warm CLI process, asserts an index cache hit, then exercises a fresh MCP server and a second request over its existing connection. It asserts complete, identical JSON query results and the known dependent. Time is wall-clock, including CLI process startup and validation; MCP warm time assumes an already running server. Payload sizes compare compact CLI stdout with MCP **text content**, not total protocol traffic. Three repetitions per repository, Linux, Node v24.24.0.

| Repository | Revision                                   | Indexed files | Dependents | CLI cold median | CLI warm median | MCP start + first median | MCP warm median | CLI / MCP text bytes |
| ---------- | ------------------------------------------ | ------------: | ---------: | --------------: | --------------: | -----------------------: | --------------: | -------------------: |
| QuestPilot | `b9d44add5183b9d091501b036d461ed4897113e1` |           543 |         21 |          861 ms |          634 ms |                   708 ms |            6 ms |          1385 / 1525 |
| UniMart    | `75597ec9e50ce3dbb4cc6b4c57577da643df507e` |           235 |          1 |          650 ms |          519 ms |                   542 ms |            3 ms |            168 / 208 |

Raw measurements: [QuestPilot](evals/questpilot.json), [UniMart](evals/unimart.json). All six trials passed query parity. The 21 QuestPilot paths also matched the lexical import search exactly; the one UniMart file contains the service package import and uses `service.NewOrderService`. Go edges represent package imports, not proof of calls to an individual file.

**Interpretation:** Persistent CLI avoids rebuilding unchanged structure but still pays a startup and fingerprinting cost. CLI is easier to install and use on demand, not inherently faster than a warm persistent MCP session. Batch queries are useful for amortizing startup. These measurements do not establish model token savings or end-to-end agent accuracy. No token-reduction percentage is claimed.

## Agent-level evaluation protocol (not yet run)

Run both configurations in fresh sessions at identical repository commits, model, reasoning effort, tool permissions and time limit. A: ordinary shell/file tools; B: same tools plus RepoWeft Skill and installed CLI. Keep source reading available in both. Use at least three trials per configuration and blind-check answers against source locations. Record model input/output tokens from actual usage metadata (not byte estimates), tool calls, elapsed time and accuracy. Count failed/partial answers, not only successful runs. Include a negative-control simple literal search where the Skill should not be invoked.

| Task                                                    | Expected source-backed evidence                                                                                                 |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| QuestPilot: find direct consumers of query keys         | 21 source paths in the tested revision; cite two actual imports and distinguish dependency from runtime execution               |
| UniMart: locate the order service consumer              | `api/internal/handler/order.go`, service import and constructor call; recognize nested Go modules                               |
| UniMart: trace an order creation entry point            | Locate the handler and service implementation, cite exact lines and explicitly distinguish graph evidence from source semantics |
| QuestPilot: find a single literal `questionBanks.all()` | Use targeted lexical search; don't require indexing for an isolated search                                                      |

Do not interpret transport parity as agent task accuracy. Publish any claimed token savings only after controlled agent-level evaluation.

## Scope and next parser milestone

This release candidate establishes the Skill + CLI workflow, optional MCP compatibility, cache and bounded query contracts. Static TS/JS, Python, and Go imports remain heuristic. Go maps packages to representative files and does not implement build tags, Go replacement selection or complete workspace semantics; nested aliases, dynamic dispatch, generated code, unsupported languages and ignored sources can be missed. Symbol and call extraction are not exhaustive; verify the source before editing and treat missing edges as inconclusive.

A subsequent parser milestone should introduce AST extraction behind the shared query layer, with language-specific accuracy fixtures and an extractor-version invalidation. Start with TypeScript/JavaScript, then Python and Go, and add Rust/C# only with tested resolution rules. Preserve output contracts and compare parser recall/precision before replacing the existing extractor. The transport benchmark above is a baseline, not a claim that those AST parsers are shipped.
