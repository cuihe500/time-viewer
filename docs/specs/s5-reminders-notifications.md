# Micro-Spec: S5 — 提醒调度引擎与多通道主动触达

> **切片编号**：Slice 5（Phase 1 MVP 提醒与主动触达闭环）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00006_reminders_and_channels.sql`；接口与字段契约见 `docs/openapi.yaml`。

---

## 1. 目标与范围

1. **多通道推送配置与加密管理**：
   - 支持用户自由配置并组合 7 种高触达推送通道：**Bark**、**企业微信**、**飞书**、**钉钉**、**Server酱**、**PushPlus**、**自定义 Webhook（支持自定义 Header 与 JSON 模板）**。
   - 通道凭据（Webhook URL / Token / Device Key / Secret）使用基于 `APP_SECRET` 派生的 **AES-256-GCM** 加密存储，接口返回一律脱敏；提供「测试发送」实时校验通道可用性。
2. **免消息队列的幂等提醒调度器（`server/internal/reminder`）**：
   - Go 后台协程每 30 秒通过 `SELECT ... FOR UPDATE SKIP LOCKED` 原子认领到期 `pending` 提醒，提交认领态后再并发向该用户所有已启用通道投递，彻底杜绝重复发送与长事务锁表。
   - 失败采用指数退避重试（`1m -> 5m -> 15m`，最多 3 次），并在 `reminder_delivery_logs` 记录每次 HTTP 状态码与错误信息。
   - 支持 4 类提醒场景：`scheduled`（精确/提前提醒）、`followup_nudge`（等待跟进催办）、`recurring`（周期触发预留）、`collab_change`（共同项目协作变更通知，尊重单项目静音 `project_members.muted`）。
3. **前端提醒闭环**：
   - 顶栏新增通知铃铛（`[🔔]`）弹出「提醒中心」，展示即将触发与近期提醒、快捷跳转事项详情及推送通道配置。
   - L3 事项详情抽屉新增「提醒设置」区，支持快捷提前量（15 分钟 / 1 小时 / 1 天）与自定义时间添加/取消提醒。
   - 共同项目详情支持按项目开启/关闭「免打扰静音」。

---

## 2. 数据表与 API 契约变更

- **迁移 `00006_reminders_and_channels.sql`**：新增 `notification_channels`、`reminders`、`reminder_delivery_logs` 表，并为 `project_members` 增加 `muted BOOLEAN NOT NULL DEFAULT FALSE`。
- **OpenAPI 增量**：
  - `GET/POST /api/v1/notification-channels`、`PATCH/DELETE /api/v1/notification-channels/{channelId}`、`POST /api/v1/notification-channels/{channelId}/test`
  - `GET /api/v1/reminders`、`GET/POST /api/v1/items/{itemId}/reminders`、`DELETE /api/v1/reminders/{reminderId}`
  - `PATCH /api/v1/projects/{projectId}/mute`

---

## 3. 安全边界与边界条件

1. **严格隔离**：`notification_channels`、`reminders`、`reminder_delivery_logs` 严格按 `user_id` 隔离；为事项添加提醒必须验证当前用户属于该事项所在项目的 `project_members`，跨用户访问一律 `404`。
2. **幂等防重与并发认领**：多个调度器协程同时执行 `ClaimAndProcessBatch` 时，依托 `FOR UPDATE SKIP LOCKED` 保证每条提醒最多被认领一次。
3. **无外推通道降级**：若用户尚未配置外部推送通道，提醒到期时平滑落为站内提醒已触发（`status = 'sent'`），可在顶栏铃铛中心查看，不产生无意义的失败重试循环。
4. **凭据更新语义**：编辑通道时若凭据字段留空或传入脱敏占位符，自动保留原加密凭据不覆盖。

---

## 4. 测试用例清单（严格 TDD）

- **纯函数与适配器 TDD（`server/internal/reminder/notifier_test.go`）**：AES-GCM 加解密与脱敏；7 种通道 Payload 组装、飞书/钉钉 HMAC-SHA256 签名、自定义 Webhook 模板变量转义与 Header 注入；退避时长计算。
- **真实 PostgreSQL 集成测试（`server/internal/httpx/s5_reminders_integration_test.go`）**：
  - 通道 CRUD、密钥脱敏、空密钥保留原值、空间隔离（Bob 无法操作 Alice 通道/提醒）。
  - 真实 `httptest.Server` 接收「测试发送」与调度器自动投递，验证 `FOR UPDATE SKIP LOCKED` 并发防重（双协程并发认领仅投递 1 次）。
  - 失败重试退避：模拟 Webhook 返回 `500` -> `attempts=1`、`status='pending'`、`next_attempt_at > NOW()`；达到最大重试次数后落 `status='failed'` 并写入 `reminder_delivery_logs`。
  - 共同项目静音 `PATCH /projects/{id}/mute` 校验。
