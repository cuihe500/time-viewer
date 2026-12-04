# Micro-Spec: S10 — Phase 3 效率进阶（RRULE 周期事项、AI 每日简报、iCal 订阅与轻复盘）

> **切片编号**：Slice 10（Phase 3 全量规划收官）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00009_phase3_efficiency.sql`；接口与 Schema 见 `docs/openapi.yaml`。

---

## 1. 目标与范围

1. **RRULE 周期事项与打卡推进引擎**：
   - 基于 RFC 5545（`github.com/teambition/rrule-go`）提供规则解析、校验、中文语义描述与未来 5 次排期预览（`POST /api/v1/items/rrule/preview`）。
   - `POST /api/v1/items/{itemId}/complete-occurrence`：原子写入 `item_recurrence_logs` 完成记录，并自动推进 `start_at` / `due_at` 至下一周期、保留持续时长、自动创建下一周期 `recurring` 提醒。
2. **ICS / iCal 只读日历订阅**：
   - `GET/POST/DELETE /api/v1/ical/tokens` 管理个人日历订阅令牌（AES-256-GCM 加密存原值 + SHA-256 哈希路由，支持按空间或单项目隔离订阅、随时一键撤销）。
   - `GET /api/v1/ical/{token}.ics` 输出兼容 Apple 日历 / Google Calendar / Outlook 的标准 RFC 5545 `VCALENDAR`（`VEVENT` / `VTODO` / `RRULE` / `VALARM`）；撤销后立返 `404`。
3. **AI 每日早晚简报**：
   - `GET/PUT /api/v1/brief/settings` 配置早/晚报时间、时区与 AI 总结开关；`POST /api/v1/brief/preview` 实时生成早/晚报；`POST /api/v1/brief/send-test` 通过多渠道推送测试；后台 60s 定时器按本地日期幂等投递。
4. **个人轻复盘（低焦虑温暖统计与 AI 洞察）**：
   - `GET /api/v1/review/summary?days=7|30` 聚合当前用户近 7/30 天完成率、每日趋势、类型/项目分布、跟进闭环率与周期打卡连击；`POST /api/v1/review/ai-insight` 生成温暖鼓励式 AI 复盘洞察。

---

## 2. 测试用例清单

- **后端严格 TDD 单元测试**：
  - `server/internal/item/rrule_test.go`：每日/工作日/每周/每月/非法 RRULE 校验与下一周期推进计算（保留原时长）。
  - `server/internal/phase3/ical_test.go`：RFC 5545 `VCALENDAR` 结构、文本转义、`VEVENT`/`VTODO`/`RRULE`/`VALARM` 生成及零泄密校验。
- **后端真实 PostgreSQL 集成测试（`server/internal/httpx/s10_phase3_integration_test.go`）**：
  - 00009 迁移、RRULE 预览与 `complete-occurrence` 事务推进与打卡日志落盘、iCal 令牌权限隔离与撤销后 `404`、早晚简报配置与预览、个人轻复盘跨用户零泄露统计。
- **测试环境真实 LLM + Playwright 浏览器实测**：
  - 实测在 L3 抽屉配置周期规则（可视化预设 + 未来 5 次预览 + 点击「完成本次并推进下一次」）、创建 iCal 订阅令牌并实时校验 `.ics` 合法响应、使用真实 `DeepSeek-V3.2` 预览 AI 每日早报，以及打开轻复盘面板查看 7/30 天统计图表并生成真实 AI 暖心复盘洞察，产出 `docs/features/s10-rrule-brief-ical-review.md`。
