<div align="center">

# RepoWeft

<img src="images/skill-banner.svg" alt="RepoWeft Agent Skill：本地源码与依赖图" width="100%" />

**先理解代码库，再动手修改。**

面向 AI 编程智能体的 Skill-first、本地优先代码智能工具。

[![CI](https://github.com/Congmoow/RepoWeft/actions/workflows/ci.yml/badge.svg)](https://github.com/Congmoow/RepoWeft/actions/workflows/ci.yml)
![Node.js 22+](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

[English](README.md) · 简体中文

[快速开始](#快速开始) · [命令参考](#命令参考) · [架构设计](#架构设计) · [真实仓库验证](#真实仓库验证)

</div>

RepoWeft 为 AI 编程智能体提供可复用的代码库结构地图，包括项目入口、符号、导入关系、反向依赖以及潜在变更影响。Agent 不必每次都从头广泛搜索文件，而是可以按需获取相关结构信息，再阅读必要的源码完成验证与修改。

**Agent Skill** 负责引导查询决策，**CLI** 提供可控规模的机器可读结果，**持久化本地索引** 负责复用已有分析。MCP 作为可选集成保留，而不再是使用前提。

## 为什么选择 RepoWeft？

| 能力 | 为 Agent 提供什么 |
| --- | --- |
| 项目理解 | 技术栈、入口、脚本、关键文件与限制深度的目录树。 |
| 精准导航 | 查找文件与符号，定位源码，并进行限定范围的字面量或正则搜索。 |
| 依赖分析 | 查询直接导入、反向依赖、核心模块以及最短导入路径。 |
| 影响分析 | 修改前分析指定文件或 Git 工作区变更的潜在波及范围。 |
| 上下文复用 | 跨 CLI 进程复用经过内容校验的本地索引，支持批量查询。 |
| 本地优先 | 不需要 AI API Key、源码上传、外部分析服务或向量数据库。 |

## 快速开始

**环境要求：** Node.js 22+、pnpm 10。

Skill-first 版本已合入 `main`。新版 npm 包发布前，从源码构建：

```bash
git clone https://github.com/Congmoow/RepoWeft.git
cd RepoWeft
pnpm install --frozen-lockfile
pnpm build
npm install -g .
repoweft --help
```

也可以使用 `node /absolute/path/to/RepoWeft/dist/cli.js` 直接运行构建产物，无需全局安装。若要在 Agent 中使用 Skill，请确保 `repoweft`（或支持新版命令的 `repomapper`）在 Agent 的 PATH 中。

### 1. 为项目安装 Agent Skill

在**目标项目根目录**运行，而非 RepoWeft 源码目录：

```bash
repoweft skill install --target codex --dry-run
repoweft skill install --target codex
```

| Agent | 安装目标 | 项目内安装位置 |
| --- | --- | --- |
| Codex | `codex` | `.agents/skills/repo-weft/` |
| Claude Code | `claude` | `.claude/skills/repo-weft/` |
| Cursor | `cursor` | `.cursor/skills/repo-weft/` |
| 其他兼容 Agent | `agents` | `.agents/skills/repo-weft/` |

必要时在 Agent 客户端重新打开项目。安装仅复制内置的 [SKILL.md](skills/repo-weft/SKILL.md) 和命令参考，不会修改 `AGENTS.md`、全局设置、Git hooks 或已有 MCP 配置。已有非托管 Skill、用户修改过的 Skill 文件均不会被覆盖。

卸载未修改的托管 Skill：

```bash
repoweft skill uninstall --target codex
```

### 2. 探索代码库

```bash
repoweft overview --limit 20
repoweft tree src --depth 2 --limit 50
repoweft search Auth --kind symbol --limit 15
repoweft inspect src/auth.ts --limit 20
```

也可以直接向 Agent 提出任务，例如：

> 在修改认证模块之前，找到认证逻辑的实现，分析它的直接依赖者，并指出我应该检查或测试的文件。

Skill 会引导 Agent 选择相关查询，并在修改前验证源码证据。对于单次简单字符串搜索，普通 `rg` 或精准文件读取可能更加合适。

### 3. 修改前评估影响范围

```bash
repoweft imports src/auth.ts
repoweft dependents src/auth.ts --limit 20
repoweft path src/main.ts src/auth.ts
repoweft impact --path src/auth.ts --depth 2 --limit 40
repoweft impact --changed --depth 2 --limit 40
```

文件路径相对于目标仓库；以上文件名为示例，请替换为项目中的真实路径。可通过 `-C /path/to/repo` 查询其他仓库，不必切换当前目录。

## 命令参考

结构查询默认向 stdout 输出紧凑 JSON，可限制结果规模。支持的列表会返回总量和截断信息，方便 Agent 缩小查询范围或分页。

| 命令 | 用途 |
| --- | --- |
| `index` / `status` | 构建、校验或查看本地索引状态。 |
| `overview` / `tree` | 了解项目元信息和有界目录结构。 |
| `search <pattern>` | 按关键词或 glob 查找文件、目录和符号。 |
| `grep <pattern>` | 支持字面量、正则和 glob 范围的内容搜索。 |
| `inspect <path>` | 查看文件符号、导入、反向依赖及可用调用证据。 |
| `imports <path>` | 查询文件的直接正向依赖（fan-out）。 |
| `dependents <path>` | 查询文件的直接反向依赖（fan-in）。 |
| `hubs` | 按被依赖程度识别核心文件。 |
| `path <from> <to>` | 沿导入方向追踪最短依赖路径。 |
| `impact --path <path>` | 分析传递性反向依赖影响，可重复 `--path` 或使用 `--changed`。 |
| `batch --input <file>` | 使用同一份索引执行最多 20 个经过校验的查询。 |

具体参数、分页、返回结构与限制参见[命令契约](skills/repo-weft/references/commands.md)。原有诊断命令（`scan`、`doctor`、`affected`、`agents`、`init`）仍然保留，可通过 `repoweft --help` 查看。

### 批量执行相关查询

将以下内容保存为 `queries.json`：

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

批量模式可以减少重复启动进程的开销，同时使相关操作使用同一份索引快照。

## 架构设计

```mermaid
flowchart LR
    A[AI 编程智能体] --> S[Agent Skill]
    S --> C[CLI / JSON]
    A -. 可选 .-> M[MCP Server]
    C --> Q[共享查询层]
    M --> Q
    Q --> I[结构索引]
    I --> R[本地代码库]
    I <--> P[持久化缓存]
```

- **Skill：** 意图识别、查询选择、输出控制、新鲜度检查与源码验证。
- **查询层：** CLI 和 MCP 共享相同的结构查询逻辑。
- **索引层：** TypeScript/JavaScript、Python、Go 的静态导入关系，以及轻量级 TS/JS 符号与调用关系。
- **缓存层：** 内容哈希、格式与提取器版本校验，增量复用和安全重建。CLI 缓存默认位于仓库外，可选 MCP Server 则维护监听工作区的内存索引。

通过 `repoweft status` 查看缓存状态。设置 `REPOWEFT_NO_CACHE=1` 可禁用持久化，设置 `REPOWEFT_CACHE_DIR` 可指定缓存目录。

## 可选 MCP 集成

按需使用时推荐 Skill + CLI；如果已有 MCP 工作流，或需要长期运行、监听文件变化的索引，仍可使用原有 stdio Server 和工具名称：

```bash
repoweft serve . --mcp
```

对于采用 MCP JSON 配置的客户端，显式指定目标仓库：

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

现有 `repomapper_*` 工具及安装命令保持兼容。使用 `repoweft install --print-config codex` 预览客户端配置；`repoweft install --target codex --yes` 安装 MCP 配置，`repoweft uninstall --target codex --yes` 移除该项。

## 真实仓库验证

Skill-first 版本通过了 **102 项自动化测试**，并在两个真实仓库的 6 轮基准测试中验证 CLI 与 MCP 查询结果完全一致：

| 仓库 | 索引文件数 | 已验证的直接依赖者数 | CLI/MCP 一致性 |
| --- | ---: | ---: | --- |
| [QuestPilot](https://github.com/Congmoow/QuestPilot) | 543 | 21 | 3/3 |
| [UniMart](https://github.com/Congmoow/UniMart) | 235 | 1 | 3/3 |

具体仓库版本、原始耗时、实验方法及限制见[可复现验证报告](docs/skill-first-validation.md)。这些是接口层的实测结果，并非模型 Token 节省率或完整语义准确率的证明。

## 能力边界与隐私

RepoWeft 提供导航证据，而不是完整语义图或运行时行为证明。当前静态导入解析和 TS/JS 符号、调用提取仍采用启发式方法，可能遗漏不支持的语言、动态行为、复杂别名及被忽略文件。Go 导入解析到包的代表文件，不等于单个函数的调用关系；被删除的文件也可能无法在当前索引中找到。修改前始终核验相关源码、配置与测试。

分析器在本地运行，不调用 LLM 或上传源码。Agent 读取分析结果后的数据处理方式，取决于对应客户端的隐私策略。

## 本地开发

```bash
pnpm install --frozen-lockfile
pnpm dev -- --help
pnpm check
```

项目使用 TypeScript、Commander、Zod、tsup、Vitest、ESLint 和 Changesets。后续将继续推进 AST 解析能力和受控的端到端 Agent 评估，详见[验证报告](docs/skill-first-validation.md#scope-and-next-parser-milestone)。

原 npm 包名 `repo-mapper-cli`、可执行命令 `repomapper` 与原 MCP 标识均保持兼容，项目统一采用 RepoWeft 品牌。

## 许可证

[MIT](LICENSE) · 由 [Congmoow](https://github.com/Congmoow) 开发。
