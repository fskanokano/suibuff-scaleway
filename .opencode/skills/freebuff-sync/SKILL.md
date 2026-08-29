---
name: freebuff-sync
description: Sync freebuff2api proxy behavior with official Freebuff source (common/src/constants, sdk, cli). Use when chat/completions models are unavailable (410/403), reasoning_effort rejected, Buffy prefix 403, or to mitigate cf-worker/foreign_toolset/banned detection. Covers catalog, agent, reasoning, fingerprint, ads, quota.
---

# Freebuff Behavior Sync Skill

> 沉淀自 `suibuff-scaleway` dev（`worker.js 1.8.11-dev` 对齐 `CodebuffAI/freebuff@main` 2026-08-29）。解决“反代很多模型用不了”的系统性原因：catalog 驱动 + 池隔离 + 档位钳制 + 风控检测。

## When to Use

- `/v1/chat/completions` 某模型 `400 unsupported_model` / `410 model_unavailable` / `403 free_mode_invalid_agent_model` / `free_mode_cli_required`
- `reasoning_effort` 报 400 或被忽略
- `429/queue` 后频繁 `banned` / `country_blocked`
- 需从 `https://github.com/CodebuffAI/freebuff` 同步最新行为并加固反检测

## 5 大不一致根因（P0 阻断）

| # | 现象 | 官方真源 | 反代旧快照 |
|---|------|----------|------------|
| 1 | **Flash 报 unavailable，m3/Pro/ox 漏拦** | `freebuff-models.ts:1730` `FREEBUFF_PAUSED_FREE_MODEL_IDS=[m3, v4-pro, ox-alpha]`，Flash `availability:always, premium:false` | 硬编码 `PAUSED=[flash,m3]` 错杀 Flash，漏拦 ox |
| 2 | **除 mimo 外全部 400** | `SUPPORTED_FREEBUFF_MODELS:1510` 10 行 + `FREEBUFF_MODELS:1550` 5 行，`FREEBUFF_PREMIUM_MODEL_IDS:1612` `[luna,solar-pro4]` | `MODELS=[mimo]` 单条，动态 3 源 regex 阈值 100B 且缺 `knownDefaults` |
| 3 | **reasoning `medium` 到 DeepSeek 变 `low`** | `reasoning-effort.ts:56` `clampReasoningEffort` + `freebuff-models.ts:3077` `medium→high` 特例，`efforts` 按模型 | 仅 4 模型表，缺 `medium→high`，`muse-spark` 少 `minimal` |
| 4 | **`403 free_mode_cli_required`** | `free-agents.ts:729` 5 种 `FREEBUFF_ROOT_SYSTEM_PROMPT_OPENINGS`，`hasFreebuffRootSystemPromptOpening` `trimStart+startsWith` | 仅 1 种 `BUFFY`，单盲注入 |
| 5 | **`CF-Worker` 立即 `banned`** | `cf-worker-signals.ts:43` Edge 自动 `CF-Worker` + `CF-Ray`，`detectCfWorker` `ban` | 部署在 Workers，无法去头，唯一解迁出（Scaleway 已做） |

## 官方目录职责

- `common/src/constants/` — **唯一真源**：`freebuff-models.ts`（catalog/配额/PAUSED/可用性窗口）、`free-agents.ts`（`ROOT_AGENT_ID_BY_MODEL` / `WEB_BASE3` / `REVIEWER` / `FREE_MODE_AGENT_MODELS` / `FREEBUFF_ROOT_SYSTEM_PROMPT_OPENINGS`）、`reasoning-effort.ts`、`freebuff-peak-hours.ts`、`cf-worker-signals.ts`、`freebuff-trust.ts`
- `sdk/src/impl/llm.ts` — `getProviderOptions` 构造 `codebuff_metadata{run_id,client_id,cost_mode}` + `provider:{data_collection:deny}` + `streamText`
- `cli/src/hooks/use-gravity-ad.ts` / `utils/fingerprint.ts` — `POST /ads` + `ads/impression` (gravity) + `enhanced-<sha256 base64url>` 指纹 + `device{os,timezone,locale}` 真值
- `agents/base2/` — `base2-free-*` + `context-pruner` 子 run，`reviewer` 模型一致性
- `agents/base3.ts` — 单循环 harness，无 subagent

## 同步清单（按优先级）

### P0 阻断（不改则大规模不可用/封号）

1. **PAUSED + 可用性窗口** — 读 `FREEBUFF_PAUSED_FREE_MODEL_IDS`，`SUPPORTED` 仍识别但 `handleModels` 过滤；`availability: always/off_peak_only/deployment_hours` + `isDeepSeekExpensiveWindow` → `410 + availableAt` 可重试，非全局 400。文件：`freebuff-models.ts:1730,3407`
2. **models/agent 全量同步** — 弃 regex，拉官方 `freebuff-models.ts` 预解析 JSON（或 `scripts/gen-freebuff-models.json`），`MODELS` 硬编码扩至 7-10 行离线兜底；`FREEBUFF_ROOT_AGENT_ID_BY_MODEL` vs `WEB_BASE3/REVIEWER` 四表分离。文件：`freebuff-models.ts:1510`, `free-agents.ts:391`
3. **CF-Worker 缓解** — 迁出 Workers（`Scaleway Functions: handler.handle`），`CODEBUFF_API` 指向自建中继时配 `allowedZones`，`client_id` 非 `wf-*`。文件：`cf-worker-signals.ts:43`

### P1 高优

4. **reasoning 完整钳制** — 植 `reasoning-effort.ts:56` 原版 `clampReasoningEffort` + `freebuff-models.ts:3058` `medium→high` 特例；`MODEL_EFFORTS` 补 `ox-alpha/luna-es/solar-pro4/muse-spark(minimal)`。文件：`freebuff-models.ts:494-543`
5. **Buffy 多 opening** — 按 `FREEBUFF_ROOT_SYSTEM_PROMPT_OPENINGS:729` 5 选数，`normalizeMessages` 按目标 agent 选 opening，`hasBuffyOpening` `trimStart+startsWith`。文件：`free-agents.ts:729-780`
6. **指纹/设备真实化** — `stableFingerprint` 改 `sha256→enhanced-<base64url 43ch>`（优先 `node:crypto.createHash` 同步），`deriveDevice` 按 token 确定性离散 `os/timezone/locale`（非全 `macos/shanghai`）。文件：`fingerprint.ts:84`, `use-gravity-ad.ts:715`
7. **额度池重映射** — `modelPoolCategory` 读 `FREEBUFF_PREMIUM_MODEL_IDS` + `FREEBUFF_GLM_V52_MODEL_IDS` + `FREEBUFF_STANDARD_MODEL_IDS`（`STANDARD=WEB_ALL.filter(!premium)`），区分 `limited` 区。文件：`freebuff-models.ts:1612,1980`

### P2 中优

8. **ads 对齐** — `runNormalClientBehavior` 补 `messages/placementId` + `device` 真值 + `surface`，`ads/impression` 补 `userAgent/os`。文件：`use-gravity-ad.ts:138-302`
9. **流式健壮** — `streamToNonStream` 合并 `reasoning_content/tool_calls[0] + usage/finish_reason`，`classifyStreamEndRecovery` 区分可重试 silent stop。文件：`sdk/src/impl/llm.ts:202-652`
10. **会话心跳** — Desktop 多会话需 `x-freebuff-multi-session + x-freebuff-heartbeat 45s`，单 Workers 保持 `CHAIN_GAP_MS=300` 单队列。文件：`freebuff-models.ts:2095`

## Dev 已落地（`worker.js 1.8.11-dev`）

- `PAUSED=[m3,v4-pro,ox-alpha]`，Flash 回 `always/unlimited` 可用
- `MODELS` 7 行活跃兜底（mimo, flash, luna, solar-pro4, glm-5.2, glm-5.3-flash, fable）+ 动态 3 源
- `PREMIUM=[luna,solar-pro4,muse-spark]` / `GLM=[glm-5.2]` / `STANDARD=[mimo,flash,glm-5.3-flash,fable]`
- `MODEL_EFFORTS` 全量 + `medium→high` 深seek 特例
- `BUFFY_OPENINGS` 5 选 1 + `hasBuffyOpening`
- `stableFingerprint` sha256 优先 + `deriveDevice` 号间离散

## 验证

```bash
npm i
FREEBUFF_TOKEN=dummy FREEBUFF_API_KEY=test node -e '
import {handle} from "./handler.js";
const e={httpMethod:"GET",path:"/v1/models",headers:{host:"localhost",Authorization:"Bearer test"},queryStringParameters:null,body:"",isBase64Encoded:false,requestContext:{httpMethod:"GET"}};
handle(e,{},null).then(r=>console.log(JSON.parse(r.body).data.map(x=>x.id)))
'
# 期望含 flash 不含 m3/pro/ox，且 10 条
```

## 参考

- `common/src/constants/freebuff-models.ts:1730` `FREEBUFF_PAUSED_FREE_MODEL_IDS`
- `common/src/constants/free-agents.ts:391` `FREEBUFF_ROOT_AGENT_ID_BY_MODEL`, `729` `FREEBUFF_ROOT_SYSTEM_PROMPT_OPENINGS`
- `common/src/constants/reasoning-effort.ts:56` `clampReasoningEffort`
- `common/src/constants/cf-worker-signals.ts:43` `CF-Worker`
- `cli/src/utils/fingerprint.ts:84` `enhanced-`, `cli/src/hooks/use-gravity-ad.ts:715` device
