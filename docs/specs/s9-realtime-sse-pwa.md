# Micro-Spec: S9 — 共同项目实时 SSE 同步、协作变更提醒与移动端 PWA 深度适配

> **切片编号**：Slice 9（Phase 2 实时协作与移动端体验收官）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：SSE 接口与事件契约见 `docs/openapi.yaml`（`GET /api/v1/events/stream` 与 `RealtimeEvent`）。

---

## 1. 目标与范围

1. **纯 Go 内存 SSE Hub（零 Redis 依赖）**：
   - `GET /api/v1/events/stream` 基于 `http.Flusher` 提供 Server-Sent Events 长连接，每 `25s` 发送 `: ping\n\n` 心跳保活（适配反向代理 `300s` 超时）。
   - **路由超时隔离**：`/api/v1/events/stream` 移出 `chi` 60 秒 REST 超时中间件，避免长连接被误断。
   - **严格按成员权限广播**：事件发布时从 PostgreSQL 查询目标 `project_id` 的实时 `project_members`，仅向该项目成员推送；个人空间事件仅同步给本人其他在线端，严禁跨用户泄露。
2. **共同项目协作变更提醒（尊重 `muted` 静音）**：
   - 当协作者在共同项目中新建/更新/排期调整/评论事项时，自动为该项目内未静音（`project_members.muted = FALSE`）的其他成员写入 `collab_update` 提醒，由已有 `SKIP LOCKED` 调度器按个人渠道配置投递并展示于站内通知中心。
3. **前端实时自动刷新与轻量协作 Toast**：
   - `useRealtimeSync` 自动连接 `/api/v1/events/stream`，收到事件即时刷新 TanStack Query 缓存（无需手动刷新页面），并对他人触发的协作变更弹出轻量可点击 Toast（一键直达 L3 详情抽屉）。
4. **移动端 PWA 深度适配（PRD §3.1）**：
   - 移动端底部导航重构为精简 4 槽：`今日` | `时间轴` | `+ AI 速记`（主按钮）| `更多`（底部抽屉菜单，承载日历/看板/清单/人物/空间与设置），并支持离线状态提示与 `beforeinstallprompt` 安装横幅。

---

## 2. 测试用例清单

- **后端严格 TDD 单元测试（`server/internal/realtime/hub_test.go`）**：
  - 并发订阅/退订竞态安全（`-race`）、同用户多端广播、跨用户严格隔离、慢消费者非阻塞丢弃不死锁。
- **后端真实 PostgreSQL 集成测试（`server/internal/httpx/s9_realtime_integration_test.go`）**：
  - Alice/Bob（同共同项目）与 Charlie（非成员）同时建立 SSE 长连接；Alice 修改共同事项并评论 → Bob 实时收到 `item.updated` & `comment.created`，Charlie 零接收；Alice 修改个人事项 → Bob 零接收；验证 `collab_update` 提醒遵守 `project_members.muted` 静音开关。
- **测试环境双浏览器实时协作 + 移动端 Playwright 实测**：
  - 同时打开 `demo_alice` 与 `demo_bob` 两个独立浏览器上下文，Alice 修改共同项目事项并发表评论，断言 Bob 浏览器在不刷新的情况下实时收到 Toast 且页面 DOM 自动同步；
  - 切换 `390×844` 移动端视口验证 4 槽底部导航、`+ AI 速记` 与 `更多` 底部抽屉，产出 `docs/features/s9-realtime-sse-pwa.md`。
