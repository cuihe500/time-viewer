# Slice 10 功能说明文档 — Phase 3 效率进阶（RRULE 周期事项、AI 每日简报、iCal 订阅与轻复盘）

> **所属阶段**：Phase 3 V1.5 效率进阶（全量规划正式收官）  
> **交付日期**：2026-12-04  
> **关联 Micro-Spec**：[s10-rrule-brief-ical-review.md](../specs/s10-rrule-brief-ical-review.md)

---

## 1. 功能概览

Slice 10 补齐了 `docs/PRD.md` 与 `docs/ARCHITECTURE.md` 中规划的全部 **Phase 3 效率进阶能力**，让个人习惯追踪、每日节奏感知、外部系统日历联动与低焦虑周期复盘形成完整闭环。

### 核心能力清单
1. **RRULE 周期事项引擎与一键打卡推进**：
   - 基于 RFC 5545 标准（`github.com/teambition/rrule-go`）实现重复规则校验、中文语义翻译与未来多次排期预览（`POST /api/v1/items/rrule/preview`），前端提供「每天 / 每个工作日 / 每周五 / 每月 1 日 / 自定义 RFC 5545」可视化配置。
   - 点击 **「完成本次并推进下一次」**（`POST /api/v1/items/{itemId}/complete-occurrence`）在单一 PostgreSQL 事务内写入周期打卡日志（`item_recurrence_logs`），保留原持续时长并自动将 `start_at` / `due_at` 推进至下一周期，同时自动在下一周期前 15 分钟创建 `recurring` 主动提醒并同步广播 SSE。
2. **AI 每日早晚简报（Daily Brief）**：
   - 支持分别开关早安简报与晚间轻复盘、配置个人本地时间与时区、切换「LLM 温暖润色 / 内置模板降级」，并支持实时预览与多渠道测试推送（复用 Bark / 企微 / 飞书 / 钉钉 / Server酱 / PushPlus / 自定义 Webhook）。
   - 服务端内置轻量 60 秒后台调度器，按用户本地日期严格幂等投递（每日早/晚各最多触发一次）。
3. **ICS / iCal 只读日历订阅**：
   - 支持创建多条独立订阅令牌（可按「全部空间 / 仅个人空间 / 仅共同项目」或指定单个项目隔离范围），令牌原文经服务端 AES-256-GCM 加密存库、页面脱敏展示防窥屏，并可通过 SHA-256 哈希 O(1) 鉴权提供标准 RFC 5545 `text/calendar` 流（含 `VEVENT`、`VTODO`、`RRULE` 与提前 15 分钟 `VALARM`），撤销后立即返回 `404`。
4. **个人轻复盘与 AI 暖心洞察（Light Review）**：
   - 严格按当前用户可见范围聚合近 7 天 / 30 天的推进完成率、已完成数（含周期打卡）、跟进闭环率、周期习惯连击天数（streak）、每日推进节奏柱状图以及按事项类型与空间项目的分布占比，并支持一键生成温暖、低焦虑、鼓励式的 AI 周期复盘建议。

---

## 2. 测试环境浏览器实测与界面展示

### 2.1 L3 详情抽屉 — RRULE 周期配置与一键推进打卡
在事项「每周五整理周报与生活清单」详情抽屉中选中「每周五」预设保存 `FREQ=WEEKLY;BYDAY=FR` 后，点击 **「完成本次并推进下一次」**：
- 系统记录本次打卡日志并将截止时间从 `12/04 18:00` 自动推进至下周五 `12/11 18:00`；
- 上方「主动提醒」区块自动新增 `12/11 16:45 待触发 · 周期事项下一次提醒（每周（周五））`。

![L3 详情抽屉 RRULE 周期配置与一键打卡推进](./images/s10-rrule-recurrence.png)

### 2.2 AI 每日早晚简报配置与实时预览
点击左侧栏「简报与日历订阅」，开启晚间轻复盘并点击 **「预览今日早报」**，真实大模型（`Pro/deepseek-ai/DeepSeek-V3.2`）结合当日真实排期与等待跟进事项，生成温和有条理的早安简报。

![AI 每日早晚简报配置与实时预览](./images/s10-daily-brief.png)

### 2.3 iCal 只读日历订阅管理与 RFC 5545 实测
切换到 **「iCal 只读日历订阅」** 标签页创建「Apple 日历 · 全部日程」，页面脱敏展示订阅前缀并提供一键复制与撤销按钮；经无 Cookie 公开访问 `.ics` 地址实测返回 `HTTP 200 text/calendar; charset=utf-8`，完整包含 `BEGIN:VCALENDAR`、`VEVENT` 与 `RRULE:FREQ=WEEKLY;BYDAY=FR`。

![iCal 只读日历订阅管理界面](./images/s10-ical-subscription.png)

### 2.4 个人轻复盘与 AI 暖心周期洞察
点击左侧栏「个人轻复盘」，直观呈现推进完成率、近 7 天已完成（含周期打卡）、跟进闭环、周期习惯连击 `1 天`、每日推进柱状图及类型/项目分布，并经真实大模型（`Pro/deepseek-ai/DeepSeek-V3.2`）生成低焦虑鼓励式周期复盘洞察。

![个人轻复盘统计图表与 AI 暖心洞察](./images/s10-light-review.png)

---

## 3. 自动化测试与上线验收记录

- **后端单元测试**：
  - `server/internal/item/rrule_test.go`：工作日跳周末预览、非法 RRULE 报错、下一周期推进保留原 90 分钟时长。
  - `server/internal/phase3/ical_test.go`：RFC 5545 CRLF、逗号/分号/换行转义、`VEVENT`/`VTODO`/`RRULE`/`VALARM` 及过滤已取消事项。
- **后端真实 PostgreSQL 集成测试（`server/internal/httpx/s10_phase3_integration_test.go`）**：在隔离 schema 上实测 00009 迁移、RRULE 预览与推进打卡、iCal 公开流与跨用户零泄露、撤销后 `404`、每日简报配置预览、以及个人轻复盘统计隔离。
- **测试环境真实模型 Playwright 端到端实测**：完整验证 RRULE 打卡推进 + 自动提醒创建、真实 LLM 早报预览、公网无 Cookie `.ics` 合法性校验、以及轻复盘图表与真实 LLM 温暖复盘生成，浏览器 `console.error` 与 `pageerror` 均为 `0`。
