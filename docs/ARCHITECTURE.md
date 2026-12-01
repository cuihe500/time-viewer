# time-viewer 系统架构与技术设计文档

> **文档状态**：初版架构规划（Architecture v0.1）  
> **核心导向**：轻量化、Docker 私有化自部署、可插拔多模态 AI、AI 辅助研发友好（AI-Friendly）

---

## 1. 架构设计原则

1. **极致轻量化（Zero Bloat）**：
   - 拒绝微服务、拒绝不必要的中间件（无需 Redis、无需 RabbitMQ/Kafka、无需独立 Node SSR 服务器）。
   - **默认单容器运行**：Docker Compose 默认**仅部署 `time-viewer` 应用容器**（Go 单二进制，内置嵌入前端静态资源），PostgreSQL 数据库由部署方外部基础设施提供（通过 `DATABASE_URL` 连接，服务启动时自动执行 SQL 迁移）。单应用容器常驻内存可控制在 **50MB 左右**，家庭 NAS / 低配云服务器轻松运行。
2. **关于前端框架的轻量取舍（React + Vite vs Next.js）**：
   - 本项目属于**登录后使用的交互密集型看板/甘特图应用**，无 SEO 诉求，且后端明确采用 **GoLang**。
   - 因此强烈推荐 **React 19 + Vite + TypeScript（SPA + PWA）** 而非 Next.js：
     - 消除独立的 Node.js 服务端进程，构建后为纯静态资源，直接通过 Go `embed.FS` 打包进单个 Go 二进制文件。
     - 甘特图拖拽、状态缓存、本地乐观更新全在客户端完成，交互响应极快，部署结构极简。
3. **AI-Friendly 工程架构**：
   - **强类型单一契约**：后端用 `sqlc` 从 SQL 自动生成强类型 Go 代码；API 层使用 OpenAPI 3.1 规范自动生成前端 TypeScript 类型与请求客户端，大幅降低 AI 写代码时的幻觉和前后端字段漂移。
   - **扁平模块化、无黑魔法**：按业务域划分清晰目录（`auth`、`space`、`item`、`ai`、`reminder`、`realtime`），避免过度抽象的 ORM 魔法或隐式依赖注入。
   - **Prompt 与 Schema 独立资产化**：AI 拆解的 System Prompt 与 Structured Output JSON Schema 独立文件管理，便于版本对比与单元测试。
4. **隐私与自主可控**：
   - 所有业务数据、语音/截图附件均保存在自有服务器磁盘与 PostgreSQL 中。
   - AI 模型接入采用可插拔协议层，既可连接云端顶尖多模态 API，也可随时切换至家庭服务器本地的 Ollama + Faster-Whisper。

---

## 2. 系统总体架构图

```mermaid
flowchart TB
    subgraph Client["客户端（浏览器 / 手机 PWA）"]
        UI["React + Vite + TypeScript\n温暖轻盈 UI / 6大视图 / 甘特图引擎"]
        Rec["Web Audio 录音 & 图片上传"]
        State["TanStack Query + Zustand\n乐观更新 & SSE 实时同步"]
    end

    subgraph Server["Go 单体服务容器（单二进制，内置静态资源）"]
        Static["Static Embed (SPA / PWA)"]
        API["HTTP API Router (chi)"]
        SSE["SSE Event Hub\n实时协作 & AI 流式输出"]
        AIOrch["AI 编排层 (Orchestrator)\n上下文注入 / 意图路由 / Schema 校验"]
        Sched["提醒调度器 (Scheduler)\n定时扫描 + 幂等投递"]
        Push["推送适配层 (Notifier)\nBark / 企微 / 飞书 / Webhook"]
    end

    subgraph Storage["持久化与外部基础设施"]
        PG[("PostgreSQL 16 (部署方外部提供)\n关系数据 + JSONB + 全文检索")]
        FS["本地挂载卷\n原始语音 / 截图附件"]
    end

    subgraph ExternalAI["可插拔 AI Provider"]
        STT["STT Provider\nWhisper API / 阿里云 / 讯飞 / Faster-Whisper"]
        LLM["LLM / VLM Provider\nOpenAI 兼容接口 (Gemini / GPT / DeepSeek / Qwen / Ollama)"]
    end

    UI <-->|"REST JSON + SSE"| API
    UI <-->|"实时事件流"| SSE
    Rec -->|"Multipart 上传"| API
    API --> AIOrch
    API --> PG
    API --> FS
    AIOrch --> STT
    AIOrch --> LLM
    Sched --> PG
    Sched --> Push
    Push -->|"HTTP Webhook / Push"| Phone["手机推送 / IM 机器人"]
```

---

## 3. 核心技术栈选型

### 3.1 前端（`web/`）
| 维度 | 选型 | 理由 |
| :--- | :--- | :--- |
| 基础框架 | **React 19 + Vite + TypeScript** | 生态最成熟、编译极快、构建产物可直接嵌入 Go 二进制 |
| 样式与组件 | **Tailwind CSS v4 + shadcn/ui + Radix UI** | 高度可定制「温暖轻盈」设计系统，代码归项目所有，对 AI 极友好 |
| 数据与状态 | **TanStack Query + Zustand** | 服务端缓存与乐观更新（拖拽甘特图即刻生效）+ 极简全局视图/筛选状态 |
| 拖拽交互 | **@dnd-kit/core** | 轻量化、无障碍友好，支撑「待排期池 -> 甘特图/日历」与看板拖拽 |
| 甘特图引擎 | **自研轻量 React 时间轴 + SVG 依赖层** | 开源重型甘特图库样式僵硬且难贴合温暖风与待排期池拖拽；自研基于时间刻度映射 + 绝对定位条块 + SVG 贝塞尔连线，代码量可控且完全贴合需求 |
| PWA 支持 | **vite-plugin-pwa** | 支持手机添加到主屏幕、全屏独立窗口体验与快捷图标 |

### 3.2 后端（`server/`）
| 维度 | 选型 | 理由 |
| :--- | :--- | :--- |
| 语言与运行时 | **Go 1.23+** | 单二进制、低内存、高并发 goroutine，天生契合私有化部署与流式 AI 编排 |
| HTTP 路由 | **go-chi/chi** | 紧贴 Go 标准库 `net/http`，零冗余魔法，AI 生成代码准确率极高 |
| 数据库访问 | **pgx/v5 + sqlc** | 直接写标准 SQL，编译期生成强类型 Go 代码，无 ORM 性能陷阱 |
| 数据库迁移 | **goose** | 纯 SQL 迁移脚本，可嵌入二进制启动时自动执行迁移 |
| 实时通信 | **原生 SSE（Server-Sent Events）** | 同时满足「AI 流式拆解输出」和「共同项目轻量实时同步」，免除复杂 WS 保活重连 |
| 定时与重复 | **原生 Ticker + rrule-go** | 极简提醒扫描器 + 标准 RFC 5545 周期规则解析 |

### 3.3 数据库（`postgres`）
- **PostgreSQL 16**：
  - 强关系完整性保证多用户/共享项目权限边界。
  - 原生 `JSONB` 存放 AI 深度拆解的扩展元数据（模糊时间提示、地点、原始提取标签、模型置信度等）。
  - 递归 CTE（`WITH RECURSIVE`）原生高效查询任务树与子任务。
  - `pg_trgm` / 内置全文检索支撑自然语言查询与关键字搜索，免除额外搜索引擎。

---

## 4. 核心数据模型设计

### 4.1 实体关系图（ER Diagram）

```mermaid
erDiagram
    users ||--o{ project_members : joins
    projects ||--o{ project_members : has
    users ||--o{ captures : creates
    users ||--o{ people : maintains
    projects ||--o{ items : contains
    captures ||--o{ items : generates
    items ||--o{ items : parent_of
    items ||--o{ item_dependencies : depends_on
    items ||--o{ item_people : involves
    people ||--o{ item_people : referenced_in
    items ||--o{ item_comments : has
    items ||--o{ reminders : triggers
    users ||--o{ notification_channels : configures

    users {
        uuid id PK
        string username
        string display_name
        string avatar_color
        string password_hash
        jsonb preferences
    }
    projects {
        uuid id PK
        string name
        string color
        string icon
        boolean is_shared
        uuid owner_id FK
        string invite_code
    }
    captures {
        uuid id PK
        uuid user_id FK
        string input_type
        text raw_text
        text transcript_text
        jsonb attachments
        jsonb ai_preview_json
        string status
    }
    items {
        uuid id PK
        uuid project_id FK
        uuid parent_id FK
        uuid capture_id FK
        uuid creator_id FK
        uuid assignee_id FK
        string type
        string status
        int priority
        string title
        text description
        string time_precision
        string fuzzy_time_label
        timestamptz start_at
        timestamptz due_at
        int progress
        string rrule
        jsonb tags
        jsonb ai_meta
    }
    people {
        uuid id PK
        uuid owner_id FK
        uuid linked_user_id FK
        string name
        jsonb aliases
        string relation
    }
    reminders {
        uuid id PK
        uuid item_id FK
        uuid user_id FK
        timestamptz remind_at
        string trigger_type
        string status
        timestamptz sent_at
    }
```

### 4.2 关键表设计要点说明
1. **空间隔离模型（`projects`）**：
   - 每位用户注册后自动拥有一个默认的个人项目（`is_shared = false`，如「个人日常」），也可新建多个个人分类项目。
   - 共同项目标记为 `is_shared = true`，成员关系记录在 `project_members(project_id, user_id, role)`。
   - **安全铁律**：所有涉及 `items` 的查询必须通过 `project_id` 校验当前 `user_id` 是否在 `project_members` 中，从底层杜绝越权查看私人数据。
2. **统一事项表（`items`）**：
   - `type`：`task` | `event` | `followup` | `memo` | `recurring` | `milestone`
   - `status`：`unscheduled`（待排期）| `todo`（待办）| `in_progress`（进行中）| `waiting`（等待他人）| `done`（已完成）| `cancelled`
   - `time_precision`：`exact`（精确到分钟）| `date_only`（精确到天）| `fuzzy`（模糊时间，如“下周弹性”）| `none`（无时间）
   - `ai_meta`（JSONB）：存储非核心但高价值的 AI 拆解标注，例如 `location`、`suggested_start_at`、`waiting_for_action`、`confidence`、`external_links`。
3. **人物聚合表（`people` + `item_people`）**：
   - 支持 `aliases`（如名称“女友”，别名 `["宝贝", "小美"]`），AI 拆解时自动归一化到同一人物实体。
   - 若该人物也是系统注册用户，可通过 `linked_user_id` 关联，自然打通共同项目负责人指派。
   - `item_people.role` 区分：`assignee`（负责人）、`waiting_for`（等待对方）、`promised_to`（我承诺给对方）、`participant`（共同参与）。
4. **原始输入溯源（`captures`）**：
   - 每次语音、粘贴文本、上传截图都会先落一条 `captures` 记录。
   - 拆解出的多条 `items` 通过 `capture_id` 关联回原始记录，用户在详情抽屉可随时回听语音或查看原聊天记录。

---

## 5. 可插拔多模态 AI 编排架构

### 5.1 Provider 抽象层
在系统设置页支持灵活配置（可按能力分别指定不同服务商，API Key 经服务端 AES-GCM 加密后入库）：

```go
// 语音转写统一接口
type STTProvider interface {
    Transcribe(ctx context.Context, audio io.Reader, filename string, lang string) (*TranscriptResult, error)
}

// 大模型 / 多模态统一接口（默认 OpenAI Compatible 协议，覆盖 95% 云端与本地模型）
type LLMProvider interface {
    ChatStructured(ctx context.Context, req ChatRequest, jsonSchema any) (*ChatResponse, error)
}
```
- **STT 支持**：OpenAI Whisper API、Groq Whisper（极速低价）、阿里云/讯飞语音接口、本地自建 Faster-Whisper HTTP 服务。
- **LLM / VLM 支持**：任何兼容 OpenAI `/v1/chat/completions` 协议的模型，包括 **Gemini、GPT-4o、DeepSeek、Qwen-VL、Claude（via proxy）、本地 Ollama**。支持配置「文本主力模型」与「识图多模态模型」分离，兼顾成本与效果。

### 5.2 AI 深度拆解管道（Capture Pipeline）
```text
[1] 输入标准化
    - 语音：调 STTProvider -> 得到原始转写文本
    - 截图：压缩编码为 Base64/URL，附带用户可选补充说明
    - 文本：直接进入下一步

[2] 轻量上下文注入（Context Injection）
    - 当前精确日期时间 + 星期 + 时区（解决“下周三”“后天”换算）
    - 当前用户的项目列表（仅 ID + 名称 + 是否共享 + 协作成员昵称）
    - 当前用户的高频人物列表（名称 + 别名）

[3] 意图路由与结构化拆解（Structured Output）
    - 识别主意图：CREATE（拆解新建）/ UPDATE（修改已有事项）/ QUERY（自然语言查询）
    - 强制输出严格符合 JSON Schema 的结构化结果

[4] 后端校验与安全兜底
    - 校验项目 ID 归属权限（防止 AI 幻觉输出非法 ID）
    - 校验时间格式与依赖环检测（DAG Check）
    - 默认标记预览状态，返回前端展示「结构化预览卡片」
```

### 5.3 核心拆解输出 Schema 示例（节选）
```json
{
  "intent": "create",
  "summary": "识别出 1 个共同旅行安排（含 2 项分工与 1 个里程碑）及 1 个工作跟进事项",
  "items": [
    {
      "temp_id": "t1",
      "type": "task",
      "title": "预订杭州往返高铁票与酒店",
      "suggested_project_id": "proj-hangzhou",
      "visibility_hint": "shared_project",
      "time_precision": "exact",
      "start_at": "2026-12-04T19:00:00+08:00",
      "due_at": "2026-12-04T23:00:00+08:00",
      "priority": 2,
      "assignee_hint": "self",
      "subtasks": ["查周五晚高铁余票", "对比西湖附近酒店"],
      "remind_at": "2026-12-04T18:30:00+08:00",
      "tags": ["出行", "预订"]
    },
    {
      "temp_id": "t2",
      "type": "followup",
      "title": "等老王发送接口文档",
      "suggested_project_id": "proj-personal",
      "visibility_hint": "private",
      "time_precision": "fuzzy",
      "fuzzy_time_label": "本周内",
      "suggested_due_at": "2026-12-04T18:00:00+08:00",
      "people": [{ "name": "老王", "role": "waiting_for" }],
      "remind_at": "2026-12-04T15:00:00+08:00",
      "tags": ["工作", "接口"]
    }
  ],
  "dependencies": [
    { "from_temp_id": "t1", "to_temp_id": "t3", "relation": "finish_to_start" }
  ]
}
```

### 5.4 自然语言修改与查询机制
- **UPDATE（修改）**：先通过轻量检索（标题模糊匹配 + 时间范围过滤）找出候选的 3~5 条现有事项提供给 LLM，LLM 输出结构化补丁（`item_id` + `patch_fields`），前端同样弹出轻量确认卡片，避免误改。
- **QUERY（查询）**：LLM 将自然语言转成安全的只读查询参数（时间范围、人物、项目、状态、类型），后端查询 PostgreSQL 后将精简结果交给 LLM 组织成清晰回答，并附带可点击跳转的事项卡片链接。

---

## 6. 提醒调度与轻量实时协作

### 6.1 提醒调度器（免消息队列的极简可靠方案）
- Go 后端启动一个轻量协程，每 **30 秒** 执行一次幂等扫描：
  ```sql
  SELECT * FROM reminders
  WHERE status = 'pending' AND remind_at <= NOW()
  ORDER BY remind_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 50;
  ```
- 扫描命中后按用户配置的推送通道并发投递，记录投递日志，失败采用指数退避重试（最多 3 次）。
- **Notifier 通道适配层**：
  - `BarkNotifier`（支持分组、角标、点击直达看板对应事项 URL）
  - `WeComNotifier` / `FeishuNotifier` / `DingTalkNotifier`（Markdown 卡片消息）
  - `ServerChanNotifier`（微信推送）
  - `GenericWebhookNotifier`（支持自定义 Header 与 JSON Body 模板）

### 6.2 轻量实时同步（SSE Event Hub）
- 客户端建立单个轻量 SSE 连接 `GET /api/v1/events/stream`。
- 当共同项目内发生 `item.created` / `item.updated` / `item.deleted` / `comment.created` 时，Go 内存 Hub 向同项目其他在线成员推送增量事件，前端自动触发 TanStack Query 缓存失效或局部更新，保证双人共同看甘特图时近实时同步。

---

## 7. Docker 私有化部署与仓库结构规划

### 7.1 极简 `docker-compose.yml` 规划（单应用容器，外接既有 PostgreSQL）

> **部署约束**：PostgreSQL 16+ 属于部署方既有基础设施，默认 `docker-compose.yml` **不包含**数据库容器；应用通过 `DATABASE_URL` 连接外部 PostgreSQL，启动时由内置 `goose` 自动检查并执行数据库迁移。

```yaml
services:
  time-viewer:
    image: time-viewer:latest
    container_name: time-viewer
    restart: unless-stopped
    ports:
      - "${APP_PORT:-8080}:8080"
    env_file:
      - .env
    environment:
      # 示例：postgres://user:pass@10.0.0.10:5432/timeviewer?sslmode=disable
      DATABASE_URL: ${DATABASE_URL}
      APP_SECRET: ${APP_SECRET}
      STORAGE_DIR: /data/uploads
      TZ: ${TZ:-Asia/Shanghai}
    volumes:
      - ./data/uploads:/data/uploads
```

### 7.2 推荐仓库目录结构（轻量 Monorepo）
```text
time-viewer/
├── CLAUDE.md                 # AI 协作规范、代码约定与架构红线（编码启动前建立）
├── docs/
│   ├── PRD.md                # 产品需求规划文档
│   ├── ARCHITECTURE.md       # 系统架构与数据模型设计
│   └── openapi.yaml          # 前后端强类型 API 契约（单一事实来源）
├── web/                      # React + Vite + TypeScript 前端
│   ├── src/
│   │   ├── api/              # 由 openapi.yaml 生成的强类型客户端
│   │   ├── components/       # 基础 UI 与全局组件（AI 捕获条、详情抽屉、待排期池）
│   │   ├── views/            # 6 大视图独立目录（today/ gantt/ calendar/ kanban/ list/ people/）
│   │   ├── stores/           # Zustand 极简状态（当前空间视角、筛选条件）
│   │   └── styles/           # 温暖轻盈主题 Token 与 Tailwind 配置
├── server/                   # Go 单体后端
│   ├── cmd/server/main.go    # 入口（内嵌 web/dist 静态资源）
│   ├── internal/
│   │   ├── config/           # 环境配置
│   │   ├── db/               # SQL 迁移脚本 + sqlc 生成代码
│   │   ├── auth/             # 登录、JWT/Session 与邀请机制
│   │   ├── project/          # 个人空间与共同项目权限管理
│   │   ├── item/             # 统一事项 CRUD、子任务、依赖、人物聚合
│   │   ├── ai/               # 可插拔 Provider、Prompt 模板、拆解管道
│   │   ├── reminder/         # 提醒调度器与推送通道适配层
│   │   └── realtime/         # SSE 实时事件 Hub
└── deploy/
    ├── Dockerfile            # 多阶段构建（Node 构建前端 -> Go 嵌入编译 -> Scratch/Alpine 极简镜像）
    └── docker-compose.yml    # 一键私有化部署编排
```

---

## 8. 下一阶段准备工作建议

在正式进入 Phase 1（MVP）编码之前，建议按顺序完成以下轻量收口：
1. 已定稿项目根目录 `CLAUDE.md`（编码规范、视觉约束与架构红线）。
2. 审阅并按需微调 `docs/PRD.md` 与 `docs/ARCHITECTURE.md` 细节。
3. 补充 **AI 拆解的真实对话样本集**（5~10 条日常语音/聊天片段），作为后续 Prompt 调优与单元测试基准。
