# CLAUDE.md — time-viewer 项目研发章程与架构约束

本项目 **time-viewer** 是一款面向个人与亲密小圈子（伴侣/好友）的 AI 驱动日常任务跟踪、多维时间可视化与提醒 Web 看板（PWA）。
任何参与本项目的开发者与 AI 助手，在设计、编码、重构与部署时**必须严格遵守本章程**。

---

## 1. 权威参考文档

开始任何功能开发或部署运维前，先查阅以下规划文档，保持产品、架构与运维高度一致：
- 产品需求与视图规范：`docs/PRD.md`
- 系统架构与数据模型：`docs/ARCHITECTURE.md`
- API 强类型契约（建立后维护）：`docs/openapi.yaml`
- **本地私有部署与发布方案（仅本地维护，严禁提交至公共仓库）**：`deploy/deployment.md`（若本地存在，**每次执行构建发布、测试/生产部署、环境变更、数据库迁移上线或应急回滚前，必须先完整阅读该文档并严格按其方案执行**）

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
├── docs/                     # PRD、架构设计、OpenAPI 契约与功能 Micro-Spec（specs/）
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
│       ├── ai/               # 可插拔 STT/LLM Provider、prompts/ 资产、evals/ 黄金样本评测、拆解管道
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

## 5. 研发工作流：轻量 SDD、垂直切片与 AI 评测（铁律）

本项目采用 **「轻量可执行 SDD + 分层精准 TDD + AI 黄金样本评测（EDD）+ 垂直切片」** 的混合约束工作流，拒绝重型官僚文档，也禁止无契约、无验证的盲写代码。

1. **垂直切片开发节奏**：
   - 严禁水平分层一次性写完所有后端接口或所有前端页面；每个功能必须按**垂直切片**端到端推进：`Micro-Spec 确认 → SQL/OpenAPI 契约 → 核心逻辑 TDD → 前端实现 → 自动化门禁与交互验收`。
2. **编码前轻量 Micro-Spec（可执行 SDD）**：
   - 启动任何新功能切片编码前，必须先输出一份精简的 **Micro-Spec**（复杂模块沉淀至 `docs/specs/<feature>.md`，小切片在编码前与用户对齐），明确：
     1. 数据表（`goose` SQL）与 API（`docs/openapi.yaml`）契约变更；
     2. 状态流转与关键边界条件（Edge Cases，如删父任务策略、模糊时间拖入甘特图后的字段变化）；
     3. 核心逻辑的测试用例清单与验收标准。
   - **禁止重复文档**：凡是 `sqlc` Schema 与 `docs/openapi.yaml` 已强类型表达的字段定义，严禁在 Markdown 中重复抄写维护。
3. **数据库契约流程**：
   - 新增/修改表结构 → 编写新的 `goose` 迁移文件（禁止修改已发布的历史迁移文件）→ 编写 `sqlc` SQL 查询 → 运行 `sqlc generate` → 使用生成的强类型方法。
   - 禁止手工修改 `sqlc` 自动生成的文件。
4. **API 契约流程**：
   - 新增/变更接口 → 先更新 `docs/openapi.yaml` → 同步生成前端强类型定义与 API 客户端 → 实现后端 Handler 与前端调用。
   - 统一 REST 风格与 JSON 错误响应格式：`{ "code": "ERROR_CODE", "message": "可读提示" }`。
5. **Prompt 资产化与黄金样本评测（EDD）**：
   - AI 拆解与意图的 System Prompt、JSON Schema 统一存放在 `server/internal/ai/prompts/`，与业务编排代码解耦。
   - 真实日常口语/聊天记录的**黄金评测集（Golden Dataset）**统一沉淀于 `server/internal/ai/evals/`（随用户收集持续扩充）；每次调整 Prompt、输出 Schema 或切换底层模型，均需运行回归评测，重点度量：JSON Schema 合规率、模糊时间保留准确率（不强行编造截止时间）、空间隔离路由准确率（不将隐私项误归入共同项目）。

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

### 7.2 TypeScript / React 前端规范
- 开启 TypeScript `strict: true`，严禁使用 `any`（必要时使用 `unknown` + 类型守卫）。
- 保持组件精简、职责单一，单个组件文件原则上不超过 300 行；复杂交互（如甘特图坐标计算、拖拽调度）拆分为纯函数工具层并附带单元测试。
- 拖拽改期、打勾完成等高频操作优先使用 TanStack Query 乐观更新，保证操作丝滑零卡顿。

### 7.3 分层测试策略（精准 TDD，拒绝盲目 Mock）
测试投入严格按风险与确定性分层，避免 AI 生成“自圆其说”或紧耦合 DOM 细节的脆弱测试：

| 层次 / 模块 | 约束模式 | 执行要求 |
| :--- | :--- | :--- |
| **空间隔离与权限边界** | **严格 TDD（真实 PG 集成测试）** | 必须先写权限矩阵用例（私密空间越权读写、非成员访问共同项目、AI 输出非法 `project_id` 拦截），**禁止仅靠 Mock 绕过真实 SQL 校验** |
| **甘特图引擎、时间换算与 DAG 依赖** | **严格 TDD（纯函数表驱动单测）** | 日期↔像素坐标映射、跨月/跨时区边界、拖拽缩放、依赖环检测与级联顺延必须先写表驱动测试再实现 |
| **提醒调度、Notifier 与安全加解密** | **严格 TDD** | 覆盖 `FOR UPDATE SKIP LOCKED` 幂等防重、失败退避重试、各通道 Payload 组装、AES-GCM 加解密与脱敏 |
| **AI Schema 校验与兜底逻辑** | **严格 TDD** | 覆盖脏 JSON、缺必填字段、非法枚举、越权项目 ID 降级回个人空间的防御性逻辑 |
| **常规 CRUD 接口** | **契约 + 主链路冒烟集成测试** | 依赖 `sqlc` + OpenAPI 强类型兜底，每个核心资源覆盖主链路 HTTP 集成测试即可，不过度测试 |
| **AI 拆解语义质量** | **EDD（黄金样本回归评测）** | 不写脆弱的字符串断言单测，通过 `server/internal/ai/evals/` 黄金样本集做量化回归（样本就位后启用） |
| **React UI 样式与交互手感** | **快速原型 + 视觉/实测验收** | 不对布局样式、Tailwind 类名和抽屉动效强制写组件单测；依靠 TS `strict`、主题 Token 与实际浏览器验收 |

### 7.4 版本控制、私有部署与交付门禁
- **私有部署方案必读铁律**：每次涉及测试或生产环境部署、发版、入口/证书配置、数据库上线或回滚前，**必须先完整阅读本地 `deploy/deployment.md`**，严格遵守其中的双环境隔离、编译交付、备份、代理转发与验收流程；严禁无视 `deploy/deployment.md` 直接使用默认 `deploy/docker-compose.yml` 盲目上线或跳过测试环境直发生产。
- **公共仓库防泄露红线**：本项目为公共 Git 仓库，严禁提交 `.env`、`deploy/deployment.md`、密钥、本地数据库文件或用户上传测试附件；严禁使用 `git add -f` 强行追踪被忽略的私有部署文件，亦严禁将服务器 IP、真实域名拓扑、端口映射、凭据路径等私有运维信息写入 `CLAUDE.md`、`README.md`、`docs/` 或代码注释。每次提交前必须执行 `git status` 与 `git diff --cached` 复核。
- 每次垂直切片交付与提交前，必须全部通过以下自动化门禁：
  - 后端：`go vet ./... && go test ./...` 通过
  - 前端：`tsc --noEmit && npm run build` 通过（配置前端单测后同步执行纯函数单元测试）
- Commit 信息遵循 Conventional Commits：`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`。
