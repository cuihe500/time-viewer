# time-viewer

> 面向个人与亲密小圈子（伴侣 / 好友）的 **AI 驱动日常任务跟踪、多维时间可视化与主动提醒 Web 看板（PWA）**。

![Status](https://img.shields.io/badge/status-v1.5%20delivered-emerald)
![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite%20%2B%20TS-61dafb)
![Backend](https://img.shields.io/badge/backend-Go%201.25%2B-00add8)
![Database](https://img.shields.io/badge/database-PostgreSQL%2016%2B-336791)

---

## ✨ 为什么做 time-viewer？

平时和伴侣、朋友或同事聊完几句话，里面往往夹杂着待办、会议、等对方回复的事、未来某天的共同计划。传统工具录入繁琐、难以直观看到跨天排期，而大型协作软件又过于冰冷臃肿。

**time-viewer** 希望做到：**聊完天打开看板，说一段话、粘贴聊天记录或传张截图，AI 帮你把里面的事项、时间、子步骤、人物与归属项目全部拆解标注出来，确认后自动落到甘特图与多维视图里，并在关键节点准时推送提醒。**

---

## 🎯 核心特性规划

- **🎙️ 全能多模态 AI 捕获与深度拆解**
  - 支持**语音录音转写**、**粘贴长文本/聊天记录**、**聊天截图/海报识图**，以及**自然语言修改与查询**。
  - 自动识别并标注多种类型：**待办任务**、**日程会议**、**等待/跟进项**、**备忘/承诺**、**周期事项**与**里程碑**。
  - 每次录入生成**结构化拆解预览卡片**，可微调后一键入库，并完整保留原始语音/文本溯源；模糊时间自动归入**待排期池**，不打断速记。
- **🗓️ 六大联动视图 & 温暖轻盈的防臃肿排布**
  - 底层统一事项模型，通过单焦点主画布 + 三级渐进式信息披露，优雅承载：
    1. **今日聚焦**：今日必做、临近日程、到期催办、共同项目动态
    2. **甘特图 / 时间轴（核心）**：个人与共同项目泳道、侧边待排期池拖拽落定、父子层级、里程碑、前置依赖连线、日/周/月/季缩放与成员忙闲对比
    3. **日历视图**：月 / 周 / 日时间块（Time-blocking）
    4. **状态看板（Kanban）**：待排期 / 待办 / 进行中 / 等待他人 / 已完成
    5. **多维清单 / 表格**：强筛选与批量操作
    6. **人物 / 跟进视角**：按关联人物聚合共同计划、我的承诺与等待回复事项
  - 双端响应式 + PWA：手机端极速速记与查阅，电脑大屏全局排期统筹。
- **👥 独立个人空间 + 共同项目轻量协作**
  - 个人空间默认严格私密，互不打扰；与伴侣/好友创建的**共同项目**支持共享排期、指派负责人、简短备注与 SSE 实时同步。
- **🔔 高触达主动提醒**
  - 内置轻量提醒调度器，优先支持 **Bark**、**企业微信 / 飞书 / 钉钉机器人**、**微信推送（Server酱/PushPlus）** 与 **自定义 Webhook**。
- **🔌 可插拔 AI Provider**
  - 统一抽象 STT 与 OpenAI 兼容 LLM/VLM 接口，自由切换云端模型（Gemini / GPT / DeepSeek / Qwen 等）或本地私有化模型（Ollama / Faster-Whisper）。
- **🪶 极致轻量化私有化部署**
  - 前端构建产物直接嵌入单一 Go 二进制中，**默认 Docker Compose 仅运行 1 个应用容器**，无 Redis、无消息队列、无独立 Node 运行时，外接部署方既有 PostgreSQL 16+ 即可启动。

---

## 🛠️ 技术栈

| 层级 | 技术选型 |
| :--- | :--- |
| **前端** | React 19 + Vite + TypeScript + Tailwind CSS v4 + shadcn/ui + TanStack Query + Zustand + `@dnd-kit/core` + `vite-plugin-pwa` |
| **后端** | Go 1.23+ + `go-chi/chi` + `pgx/v5` + `sqlc` + `goose` + 原生 SSE |
| **数据库** | PostgreSQL 16+（由部署方外部基础设施提供，应用启动时自动执行迁移） |
| **部署** | Docker 单应用容器（Go `embed.FS` 静态资源托管） |

---

## 📚 项目文档与功能实测指南

核心规划、架构约束与每个功能切片的带截图验收文档：

- [产品需求规划文档（PRD）](./docs/PRD.md) — 产品定位、AI 深度拆解体系、6 大视图与信息排布、协作提醒及路线图
- [系统架构与技术设计文档](./docs/ARCHITECTURE.md) — 轻量化单体架构、PostgreSQL 数据模型、可插拔 AI 管道、提醒调度与部署设计
- [研发章程与架构约束（CLAUDE.md）](./CLAUDE.md) — 技术红线、安全隐私铁律、AI-Friendly 契约工作流与编码规范
- [OpenAPI 3.1 接口契约](./docs/openapi.yaml) — 全量前后端强类型接口定义
- **功能说明文档（附真实环境实测截图）**：
  - [Slice 4 — 甘特时间轴、待排期池拖拽与 DAG 依赖顺延](./docs/features/s4-gantt-timeline.md)
  - [Slice 5 — SKIP LOCKED 提醒调度器与 7 通道加密推送](./docs/features/s5-reminders-notifications.md)
  - [Slice 6 — 日历视图（月/周/日时间块）与多模式状态看板](./docs/features/s6-calendar-kanban.md)
  - [Slice 7 — 人物与跟进视角、别名合并与 AI 人物归一化](./docs/features/s7-people-followup.md)
  - [Slice 8 — 多模态 VLM 截图识图与自然语言改查（UPDATE / QUERY）](./docs/features/s8-multimodal-nl-ai.md)
  - [Slice 9 — 共同项目实时 SSE 同步、协作变更提醒与移动端 PWA 适配](./docs/features/s9-realtime-sse-pwa.md)
  - [Slice 10 — RRULE 周期事项、AI 每日简报、iCal 日历订阅与个人轻复盘](./docs/features/s10-rrule-brief-ical-review.md)

---

## 🗺️ 实施路线图

- [x] **Phase 0：产品与架构规划**（PRD、系统架构设计、研发章程定稿）
- [x] **Phase 1：MVP 核心闭环**（账号与空间、语音/文本 AI 拆解预览、今日聚焦 + 甘特图与待排期池拖拽/依赖 + 清单、7 通道加密提醒与调度器、单容器 Docker 部署）
- [x] **Phase 2：V1.0 完整体验**（截图 VLM 多模态识图、自然语言 Diff 修改与问答查询、甘特图依赖/层级/忙闲、日历/看板/人物视角补齐、共同项目 SSE 实时同步、移动端 PWA 深度适配）
- [x] **Phase 3：V1.5 效率进阶**（RRULE 周期事项与打卡推进、AI 每日早晚简报、ICS 只读日历订阅、个人轻复盘与 AI 洞察）

---

## 🚀 部署说明

默认部署方式为**单应用容器 + 外接既有 PostgreSQL 16+**（不包含数据库容器），前端产物通过 Go `embed.FS` 内嵌在单一二进制中。通过 `.env` 配置数据库连接与密钥即可启动：

```bash
# 准备环境变量（DATABASE_URL / APP_SECRET 等）
cp .env.example .env

# 启动单应用容器（启动时自动通过 goose 执行数据库迁移）
docker compose -f deploy/docker-compose.yml up -d
```
