# RepoWeft command contracts

New queries emit compact JSON on stdout and errors on stderr. Every command accepts `-C /path/to/repo` and `--json` (JSON is already the default).

| Query | Examples |
|---|---|
| Index and status | `repoweft index`; `repoweft status` |
| Overview and tree | `repoweft overview --limit 40`; `repoweft tree src --depth 2 --limit 80` |
| Search | `repoweft search Auth --kind symbol --limit 20 --offset 0`; kinds file, dir, symbol, all |
| Literal content | `repoweft grep "API_URL" --glob "src/**/*.ts" --limit 20`; optional `--regex` |
| File detail | `repoweft inspect src/auth.ts --limit 40` |
| Dependencies | `repoweft imports src/auth.ts`; `repoweft dependents src/auth.ts --limit 20 --offset 0` |
| Impact | `repoweft impact --path src/a.ts --path src/b.ts --limit 30 --depth 2`; or `--changed` |
| Graph path | `repoweft path src/a.ts src/b.ts --max-paths 3 --max-depth 12` |
| Core modules | `repoweft hubs --limit 10` |

List results include total/truncation metadata where applicable. Impact reports totalImpacted, levelTotals, missingRoots, and a bounded display of impacted files. Automatic Git changes include staged, unstaged and untracked paths; deleted paths are unresolved in the current graph and do not prove that no file is affected. Read the source or prior revision before drawing conclusions about deletion or rename impact.

Batch performs up to 20 validated read-only operations using one index. Save a temporary JSON array outside the project if possible, then run `repoweft batch --input /path/to/queries.json`.

```json
[
  {"op":"overview","limit":20},
  {"op":"search","pattern":"Auth","kind":"symbol","limit":20},
  {"op":"impact","paths":["src/auth.ts"],"depth":2,"limit":30}
]
```

Other operation names: tree, grep, inspect, imports, dependents, hubs, path, status, index. Path takes from/to; tree takes path/depth. Validate paths relative to the selected root. Avoid broad queries when a smaller result is sufficient. The cache lives outside the project by default; `REPOWEFT_NO_CACHE=1` disables persistence, `REPOWEFT_CACHE_DIR` selects its directory. Never manually trust or edit cached graph data.
