# CLAUDE.md — time-viewer 项目研发章程与架构约束

本项目 **time-viewer** 是一款面向个人与亲密小圈子（伴侣/好友）的 AI 驱动日常任务跟踪、多维时间可视化与提醒 Web 看板（PWA）。
任何参与本项目的开发者与 AI 助手，在设计、编码、重构与部署时**必须严格遵守本章程**。

---

## 1. 权威参考文档

开始任何功能开发前，先查阅以下规划文档，保持产品与架构高度一致：
- 产品需求与视图规范：`docs/PRD.md`
- 系统架构与数据模型：`docs/ARCHITECTURE.md`
- API 强类型契约（建立后维护）：`docs/openapi.yaml`

---

## 2. 技术栈与架构红线（不可擅自偏离）

本项目核心诉求为：**极度轻量化、零臃肿依赖、Docker 私有化部署、AI 辅助开发友好**。

### 2.1 确定技术栈
- **前端（`web/`）**：React 19 + Vite + TypeScript + Tailwind CSS v4 + shadcn/ui（Radix UI）+ TanStack Query + Zustand + `@dnd-kit/core` + `vite-plugin-pwa`。
- **后端（`server/`）**：Go 1.23+ + `go-chi/chi` + `pgx/v5` + `sqlc` + `goose` + 原生 SSE（Server-Sent Events）。
- **数据库**：PostgreSQL 16+（由部署方既有基础设施提供）。
- **交付形态**：前端构建产物通过 Go `embed.FS` 嵌入单一 Go 二进制文件中，生产环境仅运行单个 `time-viewer` 应用容器。

### 2.2 架构红线（严禁事项）
1. **严禁引入 Next.js / SSR Node 运行时**：前端保持纯 SPA/PWA，不增加额外服务进程。
2. **严禁引入重型中间件**：不得引入 Redis、RabbitMQ、Kafka、Elasticsearch 或微服务拆分；关系查询、JSONB、递归树、全文搜索与幂等提醒调度统一由 PostgreSQL + Go 原生能力完成。
3. **严禁引入重型 ORM（如 GORM）**：数据库操作统一使用 `sqlc` + 原生 SQL，保持类型安全与可预测性能。
4. **严禁在默认 `docker-compose.yml` 中捆绑 PostgreSQL**：数据库属于部署方外部基础设施，应用通过环境变量 `DATABASE_URL` 连接，并在启动时通过嵌入的 `goose` SQL 脚本自动执行迁移。

---

## 3. 目录结构与模块边界

```text
time-viewer/
├── CLAUDE.md                 # 本章程（唯一开发约束入口）
├── docs/                     # PRD、架构设计、OpenAPI 契约
├── web/                      # React + Vite + TypeScript 前端
│   └── src/
│       ├── api/              # 基于 OpenAPI 生成的强类型客户端
│       ├── components/       # 通用 UI 与全局组件（AI捕获条、预览卡片、详情抽屉、待排期池）
│       ├── views/            # 6 大视图独立目录（today/ gantt/ calendar/ kanban/ list/ people/）
│       ├── stores/           # Zustand 极简全局状态（空间视角、筛选条件）
│       └── styles/           # 温暖轻盈主题 Token 与样式
├── server/                   # Go 单体后端
│   ├── cmd/server/main.go    # 启动入口（内嵌 web/dist 静态资源）
│   └── internal/
│       ├── config/           # 环境变量与配置加载
│       ├── db/               # goose SQL 迁移 + sqlc 查询与生成代码
│       ├── auth/             # 登录鉴权、Session/JWT、邀请机制
│       ├── project/          # 个人空间与共同项目权限管理
│       ├── item/             # 统一事项 CRUD、子任务、依赖、人物聚合、备注
│       ├── ai/               # 可插拔 STT/LLM Provider、Prompt 资产、拆解管道
│       ├── reminder/         # 提醒定时扫描器与多通道 Notifier 适配层
│       └── realtime/         # SSE 实时事件总线
└── deploy/                   # Dockerfile 与单容器 docker-compose.yml
```

- 后端 `internal/` 下各领域包保持扁平，禁止循环依赖；跨模块协作通过明确定义的接口或 Service 调用。
- `web/src/views/` 下 6 大视图共享同一套 `Item` 数据模型与 TanStack Query 缓存，禁止为不同视图复制维护互不兼容的数据结构。

---

## 4. 安全、隐私与 AI 交互红线

1. **严格空间隔离（铁律）**：
   - 个人空间内容默认完全私密，共同项目仅对 `project_members` 可见。
   - **所有**涉及 `projects`、`items`、`captures`、`reminders` 的读写 API 与 SQL 查询，必须在服务端基于已鉴权的 `user_id` 强制校验归属或成员资格；严禁仅依赖前端过滤或信任请求体中的用户 ID。
2. **可插拔 AI 与最小上下文原则**：
   - AI 接入必须抽象在 `STTProvider` 与 OpenAI 兼容 `LLMProvider` 接口之后，禁止在业务代码中硬编码特定模型厂商 SDK。
   - 向外部 AI 发送请求时，仅注入当前请求用户的必要上下文（当前时间、用户可见的项目名、常用人物别名），严禁泄露其他用户私人数据。
   - 用户配置的第三方 API Key、Webhook Secret 等敏感凭据入库前必须使用基于 `APP_SECRET` 派生的 AES-GCM 加密，接口返回时一律脱敏。
3. **AI 拆解必须经由确认闭环**：
   - AI 语音/文字/识图拆解（Create）与自然语言修改（Update）默认生成**结构化预览/补丁卡片**返回前端，由用户一键确认后再落盘，禁止静默覆盖或误删现有任务。
   - 每次 AI 捕获必须保留 `captures` 原始溯源记录（原文本/转写文本/附件引用），确保信息可回溯。
   - 面对模糊时间表述，保留 `time_precision = fuzzy` 与待排期状态，不强行编造死板截止时间打断用户。

---

## 5. 契约优先与 AI-Friendly 工作流

1. **数据库变更流程**：
   - 新增/修改表结构 → 编写新的 `goose` 迁移文件（禁止修改已发布的历史迁移文件）→ 编写 `sqlc` SQL 查询 → 运行 `sqlc generate` → 使用生成的强类型方法。
   - 禁止手工修改 `sqlc` 自动生成的文件。
2. **API 契约流程**：
   - 新增/变更接口 → 先更新 `docs/openapi.yaml` → 同步更新前端强类型定义与 API 客户端 → 实现后端 Handler 与前端调用。
   - 统一 REST 风格与 JSON 错误响应格式：`{ "code": "ERROR_CODE", "message": "可读提示" }`。
3. **Prompt 资产化**：
   - AI 拆解与意图的 System Prompt、JSON Schema 统一存放在 `server/internal/ai/prompts/` 目录中，与业务编排代码解耦，方便版本追踪与样例回归测试。

---

## 6. 前端视觉与信息密度规范

1. **视觉气质**：坚持 **「温暖轻盈的生活效率风」**（暖米白浅底 + 暖暗夜模式、低饱和柔色语义区分事项类型、大圆角卡片与柔和阴影），所有颜色与圆角使用统一的 CSS 主题变量，禁止随意硬编码刺眼高饱和色值。
2. **严格控制信息密度**：
   - **单焦点主画布**：主区域每次只渲染一个视图，通过左侧可折叠导航栏切换，绝不堆叠多个复杂视图。
   - **三级渐进式信息披露**：
     - **L1 画布卡片/甘特条**：仅展示最核心 3~4 项信号（类型色标、标题、时间标签、负责人头像）。
     - **L2 悬浮预览**：Hover 显示次级摘要（子任务进度、优先级、等待对象）。
     - **L3 侧滑详情抽屉**：点击后展开全部 AI 拆解字段、子任务、前置依赖、备注与原始溯源。
3. **双端响应式**：桌面端充分释放大屏统筹能力（甘特图 + 可折叠待排期池）；移动端（PWA）精简导航与操作密度，确保随时单手可触发 AI 速记与查看今日聚焦。

---

## 7. 编码规范、测试与提交约束

### 7.1 Go 后端规范
- 遵循标准 Go 习惯用法，提交前必须通过 `gofmt` 与 `go vet ./...`。
- 显式处理所有错误，使用 `fmt.Errorf("context: %w", err)` 保留错误链；禁止静默吞错。
- 核心逻辑必须编写单元测试：权限隔离校验、AI Structured Output 校验与兜底、甘特图依赖环检测（DAG）、提醒幂等扫描与 Notifier 投递。

### 7.2 TypeScript / React 前端规范
- 开启 TypeScript `strict: true`，严禁使用 `any`（必要时使用 `unknown` + 类型守卫）。
- 保持组件精简、职责单一，单个组件文件原则上不超过 300 行；复杂交互（如甘特图坐标计算、拖拽调度）拆分为纯函数工具层并附带单元测试。
- 拖拽改期、打勾完成等高频操作优先使用 TanStack Query 乐观更新，保证操作丝滑零卡顿。

### 7.3 版本控制与交付检查
- 严禁提交 `.env`、密钥、本地数据库文件或用户上传测试附件。
- 提交前必须确认：
  - 后端：`go test ./...` 通过
  - 前端：类型检查与生产构建（`tsc --noEmit && npm run build`）通过
- Commit 信息遵循 Conventional Commits：`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`。
