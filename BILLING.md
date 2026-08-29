# Scaleway Serverless 计费与免费额度 — suibuff-scaleway 专用指南

> **时效性声明**：本文信息截至 **2026-08-29**，基于 Scaleway 官网 Pricing / Docs 与 2026-04-26 生效的调价公告；免费额度“无过期时间但可能调整”（[Billing Concepts](https://www.scaleway.com/en/docs/billing/concepts/)）。线上以 [Serverless Pricing](https://www.scaleway.com/en/pricing/serverless/) 与控制台 Cost Estimator 为准，税前价，地区 `PAR1`(巴黎) / `AMS1`(阿姆斯特丹) 一致。
>
> **关键结论**：**不是完全免费**，是 **“每月免费额度 + 超额按量付费”**。个人/小团队的 `suibuff` 代理（日均数万次以内）通常在免费额度内，**€0**。

---

## 1. 是不是免费？

### 官方定价（2026-08-12 定价页 + 2026-04-26 调价公告）

| 维度 | 免费额度（每账号每月） | 超额单价（税前） | 说明 |
|------|------------------------|------------------|------|
| **请求数** | **1,000,000 次** | **€0.15 / 1M 次**（€0.000015 / 100 次） | 每次 `event` 调用计数；成功/失败均计 |
| **资源消耗** | **400,000 GB·s** | **执行：€0.000017 / GB·s**（€1.70 / 100k GB·s） | `内存(GB) × 执行时长(s)` 按毫秒计；旧文档 2024 年为 €0.000012，本次调价后为 €0.000017（2026-06-01 生效） |
| **预留资源** | **无免费** | **€0.000005 / GB·s**（€0.50 / 100k GB·s） | 仅当 `min_scale > 0` 保温时持续计费；旧价 €0.0000036 |
| **出/入流量** | — | **免费** | Ingress/Egress 均免费（Functions 专属） |
| **日志/指标** | — | **免费** | Cockpit 日志 7 天 / 指标 31 天保留免费（[Monitor Function](https://www.scaleway.com/en/docs/serverless-functions/how-to/monitor-function/)） |

> 来源：[Serverless Pricing](https://www.scaleway.com/en/pricing/serverless/)（2026-08-12）、[FAQ Billing Functions](https://www.scaleway.com/en/docs/serverless-functions/faq/)（2025-09-24，含新价示例）、[Transparent pricing update 2026-04-26](https://www.scaleway.com/en/blog/a-transparent-update-on-scaleway-pricing/)（生效 2026-06-01）。

> **Serverless Containers 对照**（同页面）：免费 **2M 请求？** 需以官网为准；容器维度为 `vCPU·s` 200,000 免费 + GB·s 500,000 免费，超额 €0.00001 / vCPU·s 等（本文聚焦 Functions）。

### 计费公式（官方）

- **GB·s** = `(memory MB / 1024) × duration s`
- **执行费用** = `max(0, 总 GB·s - 400,000) × €0.000017`
- **请求费用** = `max(0, 总请求 - 1,000,000) × €0.00000015`
- **保温费用**（若 `min_scale >=1`）= `预留时长(s) × (memory GB) × €0.000005`（与执行费叠加）

### suibuff-scaleway 的典型成本

`suibuff` 单次 `POST /v1/chat/completions` 链路：`session` 缓存命中时约 0.3s，上游聚合 `stream→non-stream` 平均 **1.5–4s**（含推理），内存 256 MB = 0.25 GB。

| 场景 | 月请求 | 平均时长 | 月 GB·s | 月费用估算（`min_scale=0`） |
|------|--------|----------|---------|------------------------------|
| 个人日常（~3k/天） | ~90k | 3s | 90k×3×0.25=67,500 | **€0**（请求<1M 且 GB·s<400k） |
| 小团队（~15k/天） | ~450k | 3s | 337,500 | **€0** |
| 中负载 | 1M | 3s | 750,000 → 超 350k | 350k×€0.000017≈€5.95，请求=1M 免 → **~€6** |
| 官方示例 30M×0.15s×0.125GB | 30M | 0.15s | 562,500 → 超 162.5k | 执行 €2.76 + 请求 €4.35 = **€7.11**（FAQ 例1） |
| 若 `min_scale=1` 额外 保温 256MB 全月 2,592,000s | — | — | +648,000 GB·s 保温 | +648k×€0.000005≈€3.24 |

**结论**：`min_scale=0` 时，个人代理 **几乎必在免费额度内**；保温会显著增加固定成本，不建议为 `suibuff` 开保温（冷启动 <500ms，可接受）。

### 用户真实体验（抽样）

- **Codecentric 欧洲云评测（2026-02-24）**：Scaleway 控制台“非常干净直观”，比 AWS 清爽；Terraform Provider 可用，错误提示清晰；Serverless 基础能力（Functions/Containers/Queues/IAM）齐全，适合欧洲合规场景；权限模型与 AWS 差异需适应；冷启动存在但可通过 `min_scale` 或 Cron 保温缓解。[codecentric.de](https://www.codecentric.de/en/knowledge-hub/blog/serverless-from-europe-my-experience-with-scaleway-as-an-alternative-to-aws-azure-and-gcp)
- **社区共识**：免费额度对开发/测试/低流量 API 网关极友好；高频场景需关注 GB·s 与 `min_scale` 保温成本；与 AWS Lambda 对比，Scaleway 在中低调用量下性价比接近，高量时差距缩小（无 ARM 优惠）。[cirran.eu](https://cirran.eu/service-mapping/serverless-functions) / [eubuilt.eu](https://eubuilt.eu/product/scaleway-functions)
- **注意**：欧洲出口（fr-par）对 freebuff 部分模型（如依赖 US 出口的完整模式）可能受限，非计费问题但影响可用性。

---

## 2. 怎么看是否超过免费额度？

### 2.1 控制台 — Cost Manager（最常用）

1. 控制台右上角 **Billing → Consumption**，或 **Organization Dashboard → Go to Billing**。
2. 切 **Consumption** 标签 → 滚动到 **Cost Manager**。
3. 筛选：`Category = Serverless` / `Product = Serverless Functions` / `Project` / `Period = 本月` → **Filter**。
4. 图表金额为“税前、未含 voucher 折扣”的累计消费；下方明细含折扣后金额；按 `Cost` 排序可定位 Functions 行。
5. 可按 **年** 粒度回溯 5 年趋势。[Cost Manager](https://www.scaleway.com/en/cost-manager/) / [How to use the cost manager](https://www.scaleway.com/en/docs/billing/how-to/use-the-cost-manager/)（2025-10-16）。

### 2.2 账单 — Invoice 的 Free Tier 区块

每月底出账后，**Invoice → Serverless Function Free Tier** 区块会列出“已省金额”（`€` 与 `currency`(分)），即免费额度抵扣部分；若该区块为空或为 0，说明当月未产生超额费用前的全额已由免费额度覆盖（即仍在免费内）。[FAQ](https://www.scaleway.com/en/docs/serverless-functions/faq/) 末注。

### 2.3 计费告警 — Billing Alerts（推荐）

超过免费额度后才会产生扣费，设阈值告警可提前知晓。

1. **Billing → Consumption → Billing alerts → + Create a billing alert**。
2. 设 **Monthly budget**（如 €5）与 **Threshold %**（如 50%/80%/100%），选 **SMS / E-mail / Webhook**。
3. 最多 10 条告警，基于“实付金额（已扣折扣、含税前）”触发；含折扣时以实付为准。[How to use billing alerts](https://www.scaleway.com/en/docs/billing/how-to/use-billing-alerts/)（2025-09-03）。

> 亦可在 **Cockpit → Grafana** 为 Functions 配置资源告警（如 `serverless_function_cpu_usage_ratio > 90`、`memory > 90%`），但与计费告警不同，后者基于费用，前者基于性能。[Configure alerts for a function](https://www.scaleway.com/en/docs/serverless-functions/how-to/configure-alerts-functions/)（2026-01-21）。

### 2.4 API — Billing Consumption API

```bash
# 按月查消费（默认当月，YYYY-MM 可指定）
curl -H "X-Auth-Token: $SCW_SECRET_KEY" \
  "https://api.scaleway.com/billing/v2beta1/consumptions?billing_period=2026-08&category_name=Serverless"
# 返回 total_count / consumptions[] / total_discount_untaxed_value
```

详见 [Billing API - Get monthly consumption](https://www.scaleway.com/en/developers/api/billing/consumption) 与 [Retrieving monthly consumption](https://www.scaleway.com/en/docs/billing/api-cli/retrieve-monthly-consumption/)。

### 2.5 运行时 — Cockpit 日志/指标（辅助）

- **Cockpit → Serverless Functions Overview / Logs** 看 `Number of requests per second`、`Average memory usage`、`Responses status code %`、`Network bytes`，可估算 GB·s 趋势；日志检索用 Loki `https://logs.cockpit.fr-par.scw.cloud` + Token。[Monitor Function](https://www.scaleway.com/en/docs/serverless-functions/how-to/monitor-function/)。

---

## 3. 超额后如何控制成本？

- **`min_scale=0`**（本项目默认）：杜绝保温费用，仅按调用计费。
- **内存按需**：`suibuff` 256 MB 足够，128 MB 亦可（GB·s 减半），用 Cockpit 的 `memory_usage/limit` 观察后下调。
- **`max_scale`** 设合理上限（如 20），防突发刷量。
- **`timeout`** 保持 300s 但上游非流式已限 45s，避免悬挂计费。
- **告警**：设 €1/€5 两档 Billing Alert + Grafana CPU/Mem 告警。
- **定期巡检**：每月 1 号看 Cost Manager 的 Functions 行与 Invoice Free Tier 区块。

---

## 4. 常见误解

- **“Serverless 完全免费”**：否，免费额度外按表计费；未绑卡/未验证身份时配额更低，可能触发限额而非扣费（见 [Organization quotas](https://www.scaleway.com/en/docs/organizations-and-projects/additional-content/organization-quotas/)）。
- **“Ingress/Egress 要钱”**：Functions 流量免费（Containers/Jobs 可能不同）。
- **“免费额度按函数计”**：按 **账号（Organization）每月** 计，非按函数/命名空间；多函数共享 1M/400k。
- **“超额会停服”**：不会，继续计费；若欠费或配额用尽则可能 `429`/`quota exceeded`，需在 Quotas 页申请提升或绑卡验证。

---

## 5. 参考与时效

- [Serverless Pricing](https://www.scaleway.com/en/pricing/serverless/) — 2026-08-12（定价权威）
- [Serverless Functions FAQ](https://www.scaleway.com/en/docs/serverless-functions/faq/) — 2025-09-24（含新价示例）
- [Functions Billing](https://www.scaleway.com/en/docs/serverless-functions/reference-content/functions-billing/) — 2025-09-02
- [Transparent pricing update](https://www.scaleway.com/en/blog/a-transparent-update-on-scaleway-pricing/) — 2026-04-26（2026-06-01 生效）
- [Cost Manager](https://www.scaleway.com/en/cost-manager/) / [How to use the cost manager](https://www.scaleway.com/en/docs/billing/how-to/use-the-cost-manager/) — 2025-10-16
- [Billing alerts](https://www.scaleway.com/en/docs/billing/how-to/use-billing-alerts/) — 2025-09-03
- [Billing Concepts/Free tier](https://www.scaleway.com/en/docs/billing/concepts/) — 2025-08-25
- [Monitor Function (Cockpit)](https://www.scaleway.com/en/docs/serverless-functions/how-to/monitor-function/) — 2025-11-18
- [Serverless from Europe: My Experience with Scaleway](https://www.codecentric.de/en/knowledge-hub/blog/serverless-from-europe-my-experience-with-scaleway-as-an-alternative-to-aws-azure-and-gcp) — 2026-02-24（真实体验）

> 建议部署时在控制台用 **Cost Estimator**（Create function → 估算器，输入预估请求数/时长）复核当月费用；价格“税前、可能调整”，以控制台与出账单为准。

