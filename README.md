# suibuff-scaleway

> `freebuff2api-wokers` 的 Scaleway Serverless Functions 最小改动移植版 —— 完全兼容原有转发逻辑与环境变量，开箱即用。原项目：[pingmike2/freebuff2api-wokers](https://github.com/pingmike2/freebuff2api-wokers)（AGPL-3.0）

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Runtime](https://img.shields.io/badge/runtime-node20%20%7C%20node22-black)](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-runtimes/)
[![Handler](https://img.shields.io/badge/handler-handler.handle-4d4dff)](handler.js:1)

把 **freebuff / codebuff** 免费模型暴露为 **OpenAI 兼容 API** 的 Scaleway 版本：`worker.js` 零逻辑改造 + `handler.js` 网关适配层。Scaleway Functions 提供巴黎/阿姆斯特丹出口，部分地区被识别为欧洲，路由到 codebuff 上游时请以实际模型可用性为准（米兰/巴黎出口在部分 Premium 模型上可能受限）。

- 对标原版 `worker.js v1.8.10.2`（`VERSION` 未改，`GET /healthz` 同款）
- 兼容所有路由：`GET /healthz`, `GET /v1/models`, `POST /v1/chat/completions`, `POST /v1/responses`, `POST /v1/messages`, `POST /messages`, `POST /v1/messages/count_tokens`
- 完全兼容环境变量：`FREEBUFF_TOKEN`, `FREEBUFF_API_KEY`/`API_KEY`, `FREEBUFF_DEBUG`, `CODEBUFF_API`, `RELAY_KEY`
- 支持流式（SSE）与非流式（Scaleway 上缓冲后返回，客户端仍收到合法 SSE / JSON）
- 支持本地 `npm run dev`（`@scaleway/serverless-functions` 仿真网关）与线上一致

[Scaleway Functions 文档](https://www.scaleway.com/en/docs/serverless-functions/) | [Handlers 参考](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-handlers/) | [Runtimes](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-runtimes/) | [Code Examples](https://www.scaleway.com/en/docs/serverless-functions/reference-content/code-examples/)

---

## 目录

- [快速开始](#快速开始)
- [部署（控制台 / CLI / Serverless Framework）](#部署)
- [环境变量](#环境变量)
- [本地测试](#本地测试)
- [改了哪些地方（最小改动清单）](#改了哪些地方最小改动清单)
- [Scaleway Functions vs Containers](#scaleway-functions-vs-containers)
- [调用示例](#调用示例)
- [计费与免费额度](#计费与免费额度)
- [Skill](#skill)
- [许可证](#许可证)

---

## 快速开始

1. **准备凭证**：用原项目工具获取 `FREEBUFF_TOKEN`（支持多账号逗号/换行分隔，`token` 或 `token:uid`）。

```bash
git clone https://github.com/pingmike2/freebuff2api-wokers
cd freebuff2api-wokers/freebuff_tools
python3 extract_freebuff.py login
python3 extract_freebuff.py export   # 得到一行/多行 token
```

2. **部署到 Scaleway**（任选其一，见下文详细）。

3. **配置环境变量**（Function → Environment variables）：

| 变量 | 必填 | 说明 |
|------|------|------|
| `FREEBUFF_TOKEN` | ✅ | 单个或多个 token，逗号或换行分隔 |
| `FREEBUFF_API_KEY` | ☐ | 对外访问密钥，缺省 `freebuff-default-key`。也兼容 `API_KEY` |
| `FREEBUFF_DEBUG` | ☐ | `true` 开启账号路由/ upstream 调试日志 |
| `CODEBUFF_API` | ☐ | 自建中继时覆写上游，缺省 `https://www.codebuff.com` |
| `RELAY_KEY` | ☐ | 中继鉴权（有则自动加 `x-relay-key` 请求头） |

4. **连接**：Base URL `https://<function-id>.functions.fnc.fr-par.scw.cloud/v1`（或自定义域），API Key 填 `FREEBUFF_API_KEY`。

```bash
curl https://<xxx>.functions.fnc.fr-par.scw.cloud/healthz
# {"status":"ok","version":"1.8.10.2","accounts":1,...,"health_source":"worker_cache"}

curl https://<xxx>.functions.fnc.fr-par.scw.cloud/v1/models \
  -H "Authorization: Bearer $FREEBUFF_API_KEY"

curl https://<xxx>.functions.fnc.fr-par.scw.cloud/v1/chat/completions \
  -H "Authorization: Bearer $FREEBUFF_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"mimo/mimo-v2.5","messages":[{"role":"user","content":"你好"}]}'
```

---

## 部署

### 方式 A：Scaleway 控制台（最简单，无需 CLI）

1. 控制台 → **Serverless → Functions → Create namespace**（选 `fr-par` / `nl-ams`，建议 `fr-par`）。
2. **Create function**：
   - Runtime：`Node 22`（或 Node 20，Node 22 推荐，原生 `fetch`/`TransformStream`/`crypto.randomUUID`）
   - Handler：`handler.handle`（即 `handler.js` 里的 `handle` 函数）— 详见 [Handlers 参考](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-handlers/)
   - 代码：**Zip upload** — 本地执行：
     ```bash
     zip -r function.zip handler.js worker.js package.json
     ```
     上传该 zip。不要只上传 `worker.js`，必须包含 `handler.js` 网关层。
   - Memory：`256 MB`（够用；推理链路含 session/queue/流式缓冲）
   - Timeout：`300 s`（Scaleway 最大 900s，非流式聚合超时 45s，流式不设总超时）
   - Min scale：`0`（按量），Max scale：`20`（默认）
   - Privacy：`Public`（API 网关）或 `Private`（需 IAM token，见[私有函数鉴权](https://www.scaleway.com/en/docs/serverless-functions/how-to/create-auth-token-from-console/)）
   - Environment variables：填入上表（`FREEBUFF_TOKEN` 设为 **Secret** 类型）
3. **Deploy**，等待 `Ready`，用给到的 URL 测试 `/healthz` 与 `/v1/models`。

> 依据 [Functions handlers](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-handlers/) ：Node handler 语法为 `<文件>.<函数名>`，如 `handler.handle` → `handler.js` 里的 `handle`。

### 方式 B：Scaleway CLI

```bash
# 安装 https://github.com/scaleway/scaleway-cli
scw --version
scw login  # 浏览器授权

# 1. 建 namespace（若已有则跳过，记下 namespace id）
scw functions namespace create name=suibuff region=fr-par
scw functions namespace list region=fr-par

# 2. 打包
zip -r function.zip handler.js worker.js package.json

# 3. 创建 function（runtime 按需改 node20/node22，handler 必须 handler.handle）
scw functions function create \
  namespace-id=<NAMESPACE_ID> \
  name=suibuff \
  runtime=node22 \
  handler=handler.handle \
  memory-limit=256 \
  timeout=300s \
  min-scale=0 max-scale=20 \
  privacy=public \
  region=fr-par

# 4. 上传代码
scw functions function upload \
  function-id=<FUNCTION_ID> \
  zip-file=function.zip \
  region=fr-par

# 5. 配置环境变量（敏感的用 secret_environment_variables）
scw functions function update function-id=<FUNCTION_ID> region=fr-par \
  environment-variables.FREEBUFF_API_KEY=freebuff-default-key \
  environment-variables.FREEBUFF_DEBUG=false \
  secret-environment-variables.FREEBUFF_TOKEN=<你的token,逗号分隔> \
  # 可选: secret-environment-variables.RELAY_KEY=... environment-variables.CODEBUFF_API=https://relay.example.com

# 6. 部署
scw functions function deploy function-id=<FUNCTION_ID> region=fr-par
scw functions function get function-id=<FUNCTION_ID> region=fr-par  # 看 domain_name
```

参考：[用 API 创建函数](https://www.scaleway.com/en/docs/serverless-functions/api-cli/deploy-function-api/)、[用 CLI 创建函数](https://www.scaleway.com/en/docs/serverless-functions/api-cli/deploy-function-cli/)。

### 方式 C：Serverless Framework（`serverless-scaleway-functions`）

```yaml
# serverless.yml
service: suibuff-scaleway
provider:
  name: scaleway
  runtime: node22
  region: fr-par
  # 凭证来自 scw CLI 登录 或环境变量 SCW_SECRET_KEY / SCW_PROJECT_ID
plugins:
  - serverless-scaleway-functions

functions:
  suibuff:
    handler: handler.handle
    private: false
    memoryLimit: 256
    timeout: 300s
    minScale: 0
    maxScale: 20
    env:
      FREEBUFF_API_KEY: ${env:FREEBUFF_API_KEY, 'freebuff-default-key'}
      FREEBUFF_DEBUG: 'false'
      CODEBUFF_API: ${env:CODEBUFF_API, ''}
    secretEnv:
      FREEBUFF_TOKEN: ${env:FREEBUFF_TOKEN}
      RELAY_KEY: ${env:RELAY_KEY, ''}
```

```bash
npm i -D serverless serverless-scaleway-functions
npx serverless deploy
```

### 方式 D：Serverless Containers（可选，流式更优）

Scaleway Functions 对 SSE 的支持是**缓冲后返回**（本项目已处理，可用但非真流式）。若需要真·分块流式（`Transfer-Encoding: chunked` 边产边吐），建议改用 **Serverless Containers**（底层同为 scaleway serverless，支持 HTTP chunked）：

- 保留 `worker.js` + 本项目的 `server.js`（Node http server 透传流式 `response.body.getReader()` 直写 `nodeRes`，见原项目 `server.js`），容器化后部署到 `Serverless Containers` 即可。详见 [Containers 文档](https://www.scaleway.com/en/docs/serverless-containers/) 与本 README 的 `Scaleway Functions vs Containers` 一节。

---

## 环境变量

| 变量 | 类型 | 默认 | 说明 | 对应原版 |
|------|------|------|------|----------|
| `FREEBUFF_TOKEN` | Secret | — | freebuff authToken，多账号用英文逗号或换行分隔；支持 `token:uid` 显式绑定 | 完全兼容 |
| `FREEBUFF_API_KEY` | Env/Secret | `freebuff-default-key` | 对外鉴权，客户端 `Authorization: Bearer <key>` 或 `x-api-key` | 兼容 `API_KEY` 别名 |
| `FREEBUFF_DEBUG` | Env | `false` | `true` 时打印 `account_route`/`session`/`run` 调试日志 | 完全兼容 |
| `CODEBUFF_API` | Env | `https://www.codebuff.com` | 自建中继/代理上游地址 | 新增 Scaleway 兼容（原 worker 常量，此版运行时读取） |
| `RELAY_KEY` | Secret | — | 中继鉴权，自动注入 `x-relay-key` 请求头 | 新增（原 env 透传但未注入，此版自动注入） |
| `SCW_*` / `PORT` / `HOST` | — | — | 仅本地/容器开发使用 | 不影响线上 Function |

> Scaleway 控制台区分 **Environment variables** 与 **Secret environment variables**（后者加密存储，不在日志明文回显）。建议 `FREEBUFF_TOKEN`、`RELAY_KEY` 用 Secret。

---

## 本地测试

```bash
npm i
FREEBUFF_TOKEN="token1,token2" FREEBUFF_API_KEY=test npm run dev
# Server listening at http://127.0.0.1:8080
curl http://localhost:8080/healthz
curl http://localhost:8080/v1/models -H "Authorization: Bearer test"
curl -N http://localhost:8080/v1/chat/completions \
  -H "Authorization: Bearer test" -H "Content-Type: application/json" \
  -d '{"model":"mimo/mimo-v2.5","messages":[{"role":"user","content":"你好"}],"stream":true}'
```

仿真层基于官方 [`@scaleway/serverless-functions`](https://github.com/scaleway/serverless-functions-node) 的 `serveHandler`（`framework/local/*`：`formatHTTPEvent` + `emulateCoreProcess`），与线上 `event`→`Request`→`Response`→`{statusCode,headers,body}` 链路一致。详见 [Local testing](https://www.scaleway.com/en/docs/serverless-functions/reference-content/local-testing/)。

---

## 改了哪些地方（最小改动清单）

> 目标：**最小改动、完全兼容转发逻辑与环境变量**。以 `worker.js v1.8.10.2`（2210 行）为基线，`handler.js` 为增量适配层，`worker.js` 仅 6 处针式修改（<0.5% 行数），其余 2200+ 行转发逻辑保持字节级一致。

### `worker.js` 差异（`git diff worker.js`）

1. **上游地址可配置化**（`CODEBUFF_API` → `DEFAULT_CODEBUFF_API` + `getCodebuffApi(env)` / `getRelayKey(env)` / `isDebug(env)`）— 原先为常量 `const CODEBUFF_API = "https://www.codebuff.com"`，现兼容 Scaleway `process.env.CODEBUFF_API` 与 Cloudflare `env.CODEBUFF_API`，`isDebug`/`getRelayKey` 同理。
2. **`up()` 注入中继与动态 base** — 原 `fetch(CODEBUFF_API + path)` 改为 `fetch((process.env.CODEBUFF_API || CODEBUFF_API) + path)` 并自动附加 `x-relay-key`（若配置 `RELAY_KEY`）。
3. **`export default.fetch` 入口同步 env → process.env** — 首行 `if (env?.CODEBUFF_API) process.env.CODEBUFF_API = env.CODEBUFF_API` 等，保证 Cloudflare 传参语义在 Scaleway 上仍生效。
4. **`parseAccounts(env)` fallback** — `env.FREEBUFF_TOKEN || process.env.FREEBUFF_TOKEN`，Scaleway 仅有 `process.env` 时仍可解析账号池。
5. **`getApiKey(request, env)` fallback** — `env.API_KEY || env.FREEBUFF_API_KEY || process.env.API_KEY || process.env.FREEBUFF_API_KEY`，兼容两种别名与两种注入方式。
6. **`executeChat` / `executeCodeReview` 上游 URL 与 header** — `CODEBUFF_API + "/api/v1/chat/completions"` → `getCodebuffApi(env) + ...`，并在 `headers` 上按需注入 `x-relay-key`；`const debug = env.FREEBUFF_DEBUG === "true"` → `isDebug(env)`。

其余逻辑（`DYNAMIC_MODELS_*` 解析、`MODELS`/`PREMIUM_QUOTA_MODELS`/`PAUSED_MODELS`、session 队列 + 300ms 串行、`agent-runs` 链、`/v1/chat/completions`、`/v1/responses`、Anthropic `POST /v1/messages`/`count_tokens` 转换、Buffy 系统提示注入、reasoning_effort clamp、`pipeUpstreamToClient`/`streamToNonStream`/`pipeUpstreamToResponsesStream`、`handleModels` 静态列表、`healthz` 缓存快照、cooldown/health 观察）均未改动。

### 新增 `handler.js`（适配层，~120 行）

- **职责**：`Scaleway event ⇄ Fetch Request/Response`。这是唯一的新增模块，不侵入 `worker.js` 转发链路。
- **`eventToRequest(event)`**：`httpMethod`/`path`/`queryStringParameters` + `headers` + `body`/`isBase64Encoded` → `new Request(url, {method, headers, body})`；自动补 `host`/`x-forwarded-proto`，处理 `GET/HEAD` 无 body、`isBase64Encoded` 解码、对象 body → JSON。
- **`responseToScaleway(response)`**：`response.status`/`headers`/`await response.text()` → `{statusCode, headers, body, isBase64Encoded:false}`；`204` 无 body、`text/event-stream` 缓冲后返回（Scaleway Functions 无真·分块，需缓冲；Containers 可直通）。
- **`buildEnv()`**：全量拷贝 `process.env` → `env`，归一 `FREEBUFF_API_KEY`/`API_KEY`、`CODEBUFF_API`、`RELAY_KEY` 等，保证 `worker.fetch(request, env)` 的双源兼容（`env.*` 与 `process.env.*`）。
- **`handle(event, context, callback)`**：上述转换 + `worker.fetch` + 回调/返回值双兼容；异常兜底 `500 json`；`module.exports.handle` CJS 兼容；`import.meta.url` 直连时 `serveHandler(handle, 8080)` 本地启动。
- **Polyfill**：`node:stream/web` 的 `TransformStream`（若全局缺失），`TextEncoder`/`TextDecoder`/`crypto.randomUUID` 依赖 Node 20+ 原生。

### `package.json` / 部署

- 新增 `type: "module"`（`handler.js`/`worker.js` 均为 ESM，Scaleway `node22` 原生支持）、`devDependency @scaleway/serverless-functions`（本地仿真）、`scripts.zip` 一键打包、`handler: handler.handle` 文档化。
- 不引入任何运行时第三方依赖（`dependencies: {}`），保持与原 `worker.js` 单文件无依赖一致。

### 行为保证

- **完全兼容转发逻辑**：一次请求内多号重试（额度 429 / session 428/409 / 空流 / model_unavailable 410）、`300ms` 上游串行队列、活跃 session 优先复用、广告/usage 行为层、reasoning_effort 归一、工具调用签名、`/healthz` 不 fan-out 上游等均保留。
- **完全兼容环境变量**：支持原 `FREEBUFF_TOKEN` 逗号/换行/`token:uid` 解析、`FREEBUFF_API_KEY`/`API_KEY` 双别名、`FREEBUFF_DEBUG`，扩展兼容 `CODEBUFF_API`/`RELAY_KEY` 的 Scaleway 注入。
- **对外 API 不变**：路径、鉴权头（`Bearer`/`x-api-key`）、CORS（`Access-Control-Allow-*`）、SSE 事件格式、OpenAI/Anthropic/Responses 三协议一致；`X-Freebuff2api-Version: 1.8.10.2` 响应头保留。

---

## Scaleway Functions vs Containers

| 特性 | Functions | Containers |
|------|-----------|------------|
| 运行时 | 受管 Node 运行时（`node16/20/22`，`handler.handle`） | 任意容器（Dockerfile，含 `server.js`） |
| Handler | `event → {statusCode,headers,body}`（本项目 `handler.js`） | `node:http` 直通（`server.js` 的 `nodeRes.write` 流式） |
| 流式 | 缓冲后返回（可用，非真流式，`response.text()` 聚合） | 真·chunked（`response.body.getReader()` 边读边写） |
| 冷启动 | 快（<500ms 级） | 略慢（镜像拉取） |
| 计费 | 按调用 + GB-s | 同 Functions，按容器资源 |
| 适合 | 低频/突发、轻量网关 | 长流式、高并发、需自定义网络/VCPU |

若需极致流式体验，建议用本仓库 `worker.js` + 原 `server.js` 容器化：`docker build -t suibuff-scaleway && scw containers container create ...`。

---

## 调用示例

```bash
# 健康检查（免鉴权）
curl https://<func>.functions.fnc.fr-par.scw.cloud/healthz | jq .

# 模型列表（静态列表，不触发上游 session，避免顶掉活跃 chat 的 428）
curl https://<func>.functions.fnc.fr-par.scw.cloud/v1/models \
  -H "Authorization: Bearer $FREEBUFF_API_KEY" | jq .data[].id

# 非流式
curl https://<func>.functions.fnc.fr-par.scw.cloud/v1/chat/completions \
  -H "Authorization: Bearer $FREEBUFF_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"mimo/mimo-v2.5","messages":[{"role":"user","content":"写一首七言绝句"}]}' | jq .

# 流式（SSE，Functions 上为缓冲后一次性返回，语义正确；Containers 为真流式）
curl -N https://<func>.functions.fnc.fr-par.scw.cloud/v1/chat/completions \
  -H "Authorization: Bearer $FREEBUFF_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"mimo/mimo-v2.5","messages":[{"role":"user","content":"你好"}],"stream":true}'

# Anthropic 兼容
curl https://<func>.functions.fnc.fr-par.scw.cloud/v1/messages \
  -H "x-api-key: $FREEBUFF_API_KEY" -H "Content-Type: application/json" -H "anthropic-version: 2023-06-01" \
  -d '{"model":"mimo/mimo-v2.5","max_tokens":256,"messages":[{"role":"user","content":"Hello"}]}' | jq .

# Responses API
curl https://<func>.functions.fnc.fr-par.scw.cloud/v1/responses \
  -H "Authorization: Bearer $FREEBUFF_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"mimo/mimo-v2.5","input":"Explain cold start"}' | jq .
```

OpenAI SDK / one-api / LobeChat / NextChat 等将 Base URL 设为 `https://<func>.functions.fnc.fr-par.scw.cloud/v1`，API Key 填 `FREEBUFF_API_KEY` 即可。

---

## 计费与免费额度

> **是不是免费？** 是 **“每月免费额度 + 超额按量”**（每账号每月，非按函数）。个人代理通常 **€0**。详见 [BILLING.md](BILLING.md)（截至 2026-08-29，含官方调价与真实体验）。

| 维度 | 免费额度/月 | 超额单价（税前，2026-06-01 起） |
|------|-------------|----------------------------------|
| 请求 | 1,000,000 次 | €0.15 / 1M |
| 资源消耗 `GB·s = MB/1024 × s` | 400,000 GB·s | **执行** €0.000017 / GB·s；**保温** €0.000005 / GB·s（仅 `min_scale>0`） |
| 流量/日志 | — | 入/出流量免费；Cockpit 日志 7 天 / 指标 31 天免费 |

**suibuff 估算**（256 MB，3s/次）：月 90k 次 → 67k GB·s → **€0**；月 450k → 337k → **€0**；月 1M → 750k GB·s 超 350k → 约 **€6**。`min_scale=0` 时无保温费，`min_scale=1` 全月保温约 +€3.24。

**怎么看是否超额**：
- **Cost Manager**：控制台 `Billing → Consumption → Cost Manager` 筛 `Serverless / Serverless Functions / 本月`（[How to use the cost manager](https://www.scaleway.com/en/docs/billing/how-to/use-the-cost-manager/)）。
- **账单**：`Invoice → Serverless Function Free Tier` 区块显示已省金额，无该区块即未超额。
- **告警**：`Billing → Consumption → Billing alerts` 设 €1/€5 多档（SMS/Email/Webhook），基于实付金额触发（[Billing alerts](https://www.scaleway.com/en/docs/billing/how-to/use-billing-alerts/)）。
- **API**：`GET /billing/v2beta1/consumptions?billing_period=2026-08&category_name=Serverless`（[Billing API](https://www.scaleway.com/en/developers/api/billing/consumption)）。
- **运行时**：`Cockpit → Serverless Functions Overview/Logs` 看请求/内存/状态码趋势（[Monitor Function](https://www.scaleway.com/en/docs/serverless-functions/how-to/monitor-function/)）。

> 价格税前、免费额度无过期但可能调整；以 [Serverless Pricing](https://www.scaleway.com/en/pricing/serverless/)（2026-08-12）与控制台估算器为准。调价公告：2026-04-26 生效 2026-06-01（执行 €0.000012→€0.000017，保温 €0.0000036→€0.000005）。

---

## Skill

本仓库内置 [OpenCode Skill](skill.md)（亦同步为 `.opencode/skills/suibuff-scaleway/SKILL.md`）：

- 触发词：`suibuff-scaleway`、`scaleway freebuff`、`freebuff scaleway`
- 能力：解释最小改动、生成/校验 `handler.js` 适配、本地仿真、打包与 `scw`/`serverless` 部署、自定义域、排障（`428 waiting_room_required` / `429 rate_limited` / `410 model_unavailable`）
- 用法：`opencode --skill suibuff-scaleway` 或在对话中 `@skill suibuff-scaleway 部署到 fr-par`

详见 [SKILL.md](.opencode/skills/suibuff-scaleway/SKILL.md) 与 [skill.md](skill.md)。

---

## 许可证

[AGPL-3.0](LICENSE) — 继承自 [pingmike2/freebuff2api-wokers](https://github.com/pingmike2/freebuff2api-wokers) 与 [XxxXTeam/freebuff2api](https://github.com/XxxXTeam/freebuff2api)。修改与分发需保留版权声明与同协议开源。

---

## 致谢

- [pingmike2/freebuff2api-wokers](https://github.com/pingmike2/freebuff2api-wokers) — 单文件无依赖 Workers 网关与会话/额度模型
- [scaleway/serverless-functions-node](https://github.com/scaleway/serverless-functions-node) — 本地 `serveHandler` 仿真（`formatHTTPEvent`/`emulateCoreProcess`）
- [CodebuffAI/freebuff](https://github.com/CodebuffAI/freebuff) — 模型清单上游（`free-agents.ts` / `freebuff-models.ts` / `freebuff-model-ids.ts`）
