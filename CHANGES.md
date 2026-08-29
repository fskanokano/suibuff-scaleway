# 改动清单（基于 `worker.js v1.8.10.2`）

本文件详细记录 `suibuff-scaleway` 相对上游 [pingmike2/freebuff2api-wokers](https://github.com/pingmike2/freebuff2api-wokers) 的**最小改动**，便于审计与后续同步上游时合并。

## 统计

- `worker.js` 2210 行 → 2244 行（净 +34 行，6 处针式修改，<1.5%）
- 新增 `handler.js` 120 行（适配层，不侵入转发链路）
- 新增 `package.json` / `serverless.yml.example` / `README.md` / `skill.md` / `.opencode/skills/suibuff-scaleway/SKILL.md`（部署与文档）

## `worker.js` diff

```diff
-const CODEBUFF_API = "https://www.codebuff.com";
+const DEFAULT_CODEBUFF_API = "https://www.codebuff.com";
+const CODEBUFF_API = (typeof process !== 'undefined' && process.env && process.env.CODEBUFF_API) ? process.env.CODEBUFF_API : DEFAULT_CODEBUFF_API;
+function getCodebuffApi(env) { if (env && env.CODEBUFF_API) return env.CODEBUFF_API; if (typeof process !== 'undefined' && process.env && process.env.CODEBUFF_API) return process.env.CODEBUFF_API; return DEFAULT_CODEBUFF_API; }
+function getRelayKey(env) { if (env && env.RELAY_KEY) return env.RELAY_KEY; if (typeof process !== 'undefined' && process.env && process.env.RELAY_KEY) return process.env.RELAY_KEY; return ""; }
+function isDebug(env) { const v = (env && env.FREEBUFF_DEBUG) || (typeof process !== 'undefined' && process.env.FREEBUFF_DEBUG) || ""; return v === "true"; }

// export default.fetch 入口首行
+    if (env && env.CODEBUFF_API) try { process.env.CODEBUFF_API = env.CODEBUFF_API; } catch {}
+    if (env && env.RELAY_KEY) try { process.env.RELAY_KEY = env.RELAY_KEY; } catch {}
+    if (env && env.FREEBUFF_TOKEN && !process.env.FREEBUFF_TOKEN) try { process.env.FREEBUFF_TOKEN = env.FREEBUFF_TOKEN; } catch {}

// up()
-  const resp = await fetch(CODEBUFF_API + path, {
+  try { const rk = (typeof process !== 'undefined' && process.env && process.env.RELAY_KEY) ? process.env.RELAY_KEY : ""; if (rk && !headers["x-relay-key"] && !headers["X-Relay-Key"]) headers["x-relay-key"] = rk; } catch {}
+  const base = (typeof process !== 'undefined' && process.env && process.env.CODEBUFF_API) ? process.env.CODEBUFF_API : CODEBUFF_API;
+  const resp = await fetch(base + path, {

// parseAccounts
-  return (env.FREEBUFF_TOKEN || "").split(...)
+  const rawToken = (env && env.FREEBUFF_TOKEN) || (typeof process !== 'undefined' && process.env.FREEBUFF_TOKEN) || "";
+  return rawToken.split(...)

// getApiKey
-  const expected = (env.API_KEY || env.FREEBUFF_API_KEY || DEFAULT_API_KEY).trim();
+  const envKey = (env && (env.API_KEY || env.FREEBUFF_API_KEY)) || (typeof process !== 'undefined' && (process.env.API_KEY || process.env.FREEBUFF_API_KEY)) || "";
+  const expected = (envKey || DEFAULT_API_KEY).trim();

// executeCodeReview / executeChat
-  const debug = env.FREEBUFF_DEBUG === "true";
+  const debug = isDebug(env);
-  const resp = await fetch(CODEBUFF_API + "/api/v1/chat/completions", {
+  try { const rk = getRelayKey(env); if (rk) headers["x-relay-key"] = rk; } catch {}
+  const resp = await fetch(getCodebuffApi(env) + "/api/v1/chat/completions", {
 // 同理 executeChat 的两处 fetch
```

其余 2200+ 行（动态模型拉取、MODELS、额度池、session/run 生命周期、chat/completions、responses、Anthropic 转换、Buffy 注入、reasoning_effort clamp、流式管道、healthz、cooldown）**零改动**。

## `handler.js`（新增）

- `eventToRequest(event)`：Scaleway `event{httpMethod,path,headers,queryStringParameters,body,isBase64Encoded}` → `new Request(url, {method,headers,body})`
- `responseToScaleway(response)`：`Response{status,headers,body}` → `{statusCode,headers,body,isBase64Encoded}`
- `buildEnv()`：`process.env` 全量拷贝 + 归一 `FREEBUFF_API_KEY`/`API_KEY`/`CODEBUFF_API`/`RELAY_KEY`
- `handle(event,context,callback)`：上述转换 + `worker.fetch(request, env)` + callback/return 双兼容 + 异常兜底 + `module.exports` CJS 兼容 + `serveHandler` 本地启动
- Polyfill：`node:stream/web` 的 `TransformStream`（若全局缺失）

## `package.json`

- `type: "module"`（ESM）
- `main: "handler.js"` / `handler: "handler.handle"` 文档化
- `devDependency: @scaleway/serverless-functions@^1.1.2`（本地仿真）
- `dependencies: {}`（保持零依赖）

## 验证

- `GET /healthz` 免鉴权，`GET /v1/models` 静态列表（11 models，含动态），`POST /v1/chat/completions`（stream/non-stream）、`POST /v1/responses`、`POST /v1/messages`、`count_tokens` 均透传，`OPTIONS` 204，`401`/`502`/`404` 语义一致。
- 流式 SSE 在 Functions 上缓冲后返回（`text/event-stream` + 聚合 `data:`），在 Containers 上可直通 chunked。
- 本地 `FREEBUFF_TOKEN=dummy npm run dev` 与线上 `event` 链路一致（`@scaleway/serverless-functions` 的 `formatHTTPEvent`/`emulateCoreProcess`）。

## 同步上游建议

1. 用 `git diff worker.js` 对照本文件 6 处，保留即可。
2. 若上游 `worker.js` 更新 `VERSION` / `MODELS` / 会话协议，仅需重放本文件的 6 个 patch（`apply` 前 `sed` 替换 `CODEBUFF_API` 常量与 `up()` 即可）。
3. `handler.js` 无需跟随上游改动，除非 Scaleway handler 合约变化（参考 https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-handlers/）。
