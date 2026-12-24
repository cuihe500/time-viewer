# AGENTS.md — Time Viewer 1.0 工程与架构契约

> 本文件是 **Time Viewer 1.0** 仓库的权威研发导航与不可违背约束。所有开发者与 AI 助手在阅读代码、修改功能、编写测试、更新文档或准备发布时，必须严格遵守本契约（与 [CLAUDE.md](./CLAUDE.md) 保持同步，架构详则见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)）。

---

## 1. 项目定位与当前技术栈

**Time Viewer** 是一款跨平台、多用户隔离的自托管 Web 日程编织与专注工作台，单容器单二进制交付：

| 层级 | 技术基线 | 关键约束 |
|---|---|---|
| **后端（`server/`）** | Rust（Edition 2021，MSRV `1.88`）+ `axum 0.8` + `tokio` + `sqlx 0.8`（PostgreSQL）+ `rusqlite 0.32`（bundled SQLite）+ `argon2 0.5` + `rust-embed 8` | 零桌面平台绑定；严格 `cargo test` 零警告 |
| **前端（`web/`）** | React 18 + Vite 5 + TypeScript（`strict: true`）+ Tiptap 3 + Mermaid 13 + 原生 OKLCH CSS Token 主题体系（`skylight` / `coral` / `terrazzo` × 明暗双色） | 零 `@tauri-apps/*` 或 Electron 依赖；所有单测通过 `node --experimental-strip-types --test` |
| **数据与迁移** | 双存储统一门面（`server/src/storage/mod.rs`）：PostgreSQL 16 张 `tv_*` 多租户表（`server/migrations/pg/0001_init.sql` + `0002_upstream_parity.sql`）或 Per-User SQLite（`auth.sqlite3` + `users/<user_id>.sqlite3`） | 两种引擎必须保持事务与接口契约完全等价 |
| **容器交付（`deploy/`）** | 多阶段构建：`node:22-bookworm-slim` → `rust:1.88-bookworm`（`--locked`）→ `debian:bookworm-slim`（非特权 `UID 10001`，内嵌 `web/dist`） | 监听 `0.0.0.0:8080`，健康检查 `GET /api/v1/health`，支持 `read_only: true`（PostgreSQL 模式） |

---

## 2. 权威目录地图

```text
time-viewer/
├── AGENTS.md                         # 本文件：仓库级工程契约与红线
├── CLAUDE.md                         # Claude Code / AI 助手研发章程（与 AGENTS.md 同步）
├── README.md                         # 项目概览、双存储说明与快速开始
├── LICENSE                           # MIT License（保留上游版权声明）
├── THIRD_PARTY_NOTICES.md            # Dayweave（MIT）与 holiday-cn 开源致谢
├── Makefile                          # 研发与门禁命令（dev-server / dev-web / check）
├── .env.example                      # 环境变量模板（严禁提交真实 .env）
├── data/holidays/2026.json           # 内置中国法定节假日基线（编译期嵌入）
├── docs/
│   └── ARCHITECTURE.md               # 系统架构、多租户切割、API 与前端设计详则
├── deploy/
│   ├── Dockerfile                    # 三阶段单二进制镜像构建（支持 APP_VERSION）
│   └── docker-compose.yml            # 通用单容器私有化部署模板
├── server/
│   ├── Cargo.toml / Cargo.lock       # Rust 依赖锁定（uuid = "=1.18.1" 兼容 rustc 1.88）
│   ├── migrations/pg/0001_init.sql   # PostgreSQL 14 张 tv_* 复合主键多租户表
│   ├── src/
│   │   ├── main.rs / lib.rs          # 启动入口、优雅关闭、Router 与 AppState 组装
│   │   ├── config.rs                 # 环境变量解析与双存储自动选择
│   │   ├── error.rs                  # 统一 AppError 与 HTTP 状态码映射
│   │   ├── domain.rs / models.rs     # 领域规则、北京时间日期、DTO 与默认值
│   │   ├── auth.rs                   # Argon2id、tv_session Cookie、AuthUser / AdminUser
│   │   ├── pomodoro.rs               # 按 user_id 隔离的番茄钟状态机（UserPomodoroRegistry）
│   │   ├── backup.rs                 # 备份校验、PendingBackupStore（兼容 .dayweave-backup）
│   │   ├── holiday_calendar.rs       # 法定节假日解析与 jsDelivr 增量刷新
│   │   ├── webui.rs                  # rust-embed SPA 服务、MIME 与缓存策略
│   │   ├── storage/                  # mod.rs / pg.rs / pg_recurring.rs / sqlite_auth.rs / sqlite_workspace.rs
│   │   └── api/                      # mod.rs / auth.rs / workspace.rs / recurring.rs / pomodoro.rs / backup.rs / holidays.rs
│   └── tests/api_integration.rs      # SQLite & PostgreSQL 全量多租户端到端集成测试
└── web/
    ├── index.html                    # SPA 启动页与 theme-boot 引导
    ├── public/                       # logo.svg / theme-boot.js / manifest.webmanifest / sw.js / registerSW.js
    ├── dist/.gitkeep                 # 保持构建产物目录存在（构建产物本身被 git 忽略）
    └── src/
        ├── main.tsx                  # 会话启动、ErrorBoundary、残留 SW 清理与路由分发
        ├── App.tsx                   # 主工作台编排与状态同步
        ├── api/client.ts             # /api/v1/* HTTP 客户端与 401 统一拦截
        ├── components/               # AuthGate、AccountSettingsSection、WebPomodoroPanel 及核心视图组件
        ├── styles/                   # tokens.css（三主题双色）+ controls/shell/workbench/overlays/modules/insights/focus-history/pomodoro/web.css
        ├── types/timeviewer.ts       # 全局 TypeScript 类型与默认值
        └── utils/                    # 日期、快录、排程、重复规则、主题与提示音工具及 *.test.mjs 单测
```

---

## 3. 架构红线与多用户隔离铁律

1. **严格租户隔离（不可妥协）**：
   - 首位注册用户通过事务串行锁（PostgreSQL `pg_advisory_xact_lock` / SQLite 写事务）自动选举为 `admin`，其余注册用户均为 `member`。
   - 默认 `ALLOW_OPEN_REGISTER=false`，除首位管理员外，必须凭管理员签发、未撤销、未过期的一次性邀请码（`TV-XXXX-XXXX-XXXX`，核销使用行锁防并发复用）注册。
   - 认证基于服务端随机 32 字节不透明令牌：浏览器 Cookie 名为 `tv_session`（`HttpOnly; SameSite=Lax`，`COOKIE_SECURE` 在 `APP_ENV=production` 下默认 `true`），数据库仅保存令牌的 SHA-256 哈希。
   - 所有业务 API 强制通过 Axum `AuthUser` 提取器解析 `user_id`；管理 API 强制通过 `AdminUser` 校验 `role == "admin"`。**严禁信任前端传入任何 `user_id`**。
   - **PostgreSQL 模式**：全部 10 张用户业务表必须维持 `(user_id, id)`（或 `(user_id, key)`）复合主键与复合外键约束，所有业务 SQL 必须绑定当前鉴权 `user_id`。
   - **SQLite 模式**：认证与公共节假日存 `<DATA_DIR>/auth.sqlite3`，每位用户工作区物理独立存 `<DATA_DIR>/users/<user_id>.sqlite3`（WAL + `foreign_keys = ON`）。
   - **内存态隔离**：`UserPomodoroRegistry` 与 `PendingBackupStore` 均按 `user_id` 强绑定；站点级共享数据仅限法定节假日缓存。
2. **前端与跨平台 UI 约束**：
   - 严禁引入 Tauri、Electron 或任何操作系统原生 GUI 绑定。
   - 所有界面（含 `AuthGate`、设置页、弹窗与番茄钟浮层）必须统一复用 `tokens.css` 的三主题 OKLCH 变量与 `.win-app` / `.dw-titlebar` / `.dw-input` / `.dw-btn-primary` 设计系统，禁止发明未定义变量或硬编码浅色 rgba。
   - 登录/注册页顶栏保持极简（仅左侧品牌标识，不放置主题或明暗切换控件；外观通过 `theme-boot.js` 静默跟随系统/上次偏好），注册表单桌面端保持双列紧凑布局与左侧展示区等高平衡。
   - 持续保留 `web/public/sw.js`（自销毁清理垫片）与 `web/public/registerSW.js`（及 `main.tsx` 启动清理），并由 `webui.rs` 输出 `Cache-Control: no-cache` 与正确 MIME，确保从旧版 PWA 升级时浏览器自动清理旧缓存不白屏。
3. **环境变量契约（与 `server/src/config.rs` 严格一致）**：
   - `APP_ENV`（默认 `development`，设为 `production` 时默认开启 `COOKIE_SECURE=true`）
   - `APP_HOST`（默认 `0.0.0.0`）、`APP_PORT`（默认 `8080`）
   - `APP_VERSION`（优先读运行时环境变量，其次读编译期 `APP_VERSION`，回退 `CARGO_PKG_VERSION`）
   - `STORAGE_DRIVER`（可选 `postgres` / `sqlite`；留空时按 `DATABASE_URL` 协议自动识别）
   - `DATABASE_URL`（`postgres://` / `postgresql://` 或 `sqlite://`）、`DATA_DIR`（SQLite 默认 `./data`）
   - `ALLOW_OPEN_REGISTER`（默认 `false`）、`COOKIE_SECURE`（默认跟随 `APP_ENV == "production"`）、`SESSION_TTL_DAYS`（默认 `30`，范围 `1..=365`）

---

## 4. 开源合规与公共仓库安全红线

1. **MIT 协议合规**：Time Viewer 1.0 的核心日程模型、时间轴交互与视觉主题基于 [haoyz629/dayweave](https://github.com/haoyz629/dayweave)（MIT License）跨平台 Web 重构，必须完整保留 [LICENSE](./LICENSE) 与 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 中的上游版权声明。
2. **零泄露红线**：本仓库为公开 Git 仓库，**严禁**提交 `.env`、`deploy/deployment.md`、密码、Token、数据库文件或任何真实服务器 IP、域名、端口与凭据路径。每次提交前必须执行 `git status` 与 `git diff --cached` 核查。
3. **私有部署方案联动**：若本地工作区存在被忽略的 `deploy/deployment.md`，执行任何测试或生产发布前必须先完整阅读并严格遵循其服务器拓扑、备份与清理要求。

---

## 5. 语义化版本（SemVer 2.0.0）与自动化发布流水线

本项目严格遵循 [SemVer 2.0.0](https://semver.org/lang/zh-CN/) 规范，并在 `.github/workflows/` 维护公开安全的自动化流水线（严禁在 workflow 中硬编码任何服务器 IP、域名或 SSH 私钥）：

| 触发事件 | 版本命名规范（SemVer 2.0.0） | GHCR 产物标签 | 目标环境 |
|---|---|---|---|
| **PR → `main`**（`ci.yml`） | 校验 `server/Cargo.toml` 与 `web/package.json` 版本一致且合法 | 仅测试不推送 | 研发门禁 |
| **推送 `main`**（`release.yml`） | 自动基于最新正式标签推导下一小版本开发预发布号：`<X>.<Y+1>.0-dev.<YYYYMMDD>.<run>+<shortsha>`（OCI 标签将 `+` 映射为 `-`） | `ghcr.io/<owner>/time-viewer:<oci_tag>` + `:staging` | 测试环境 |
| **推送 `v*` 标签**（`release.yml`） | 严格校验 SemVer 2.0.0（如 `v1.0.0`、`v1.0.1`、`v1.1.0`、`v1.1.0-rc.1`）；正式版需同步更新 `Cargo.toml` 与 `package.json` 版本号 | `ghcr.io/<owner>/time-viewer:<oci_tag>` + `:production`（非预发布另标 `:latest`）并自动生成 GitHub Release | 生产环境 |

- **变更级别约定**：
  - `MAJOR`（主版本，如 `v2.0.0`）：不兼容的数据结构/API/架构变更；
  - `MINOR`（次版本，如 `v1.1.0`）：向下兼容的新功能；
  - `PATCH`（修订号，如 `v1.0.1`）：向下兼容的缺陷修复或样式微调；
  - 预发布/构建元数据（`-rc.1`、`-dev.YYYYMMDD.N+<sha>`）：严格按 SemVer §9–§11 排序。

---

## 6. 研发与提交门禁

每次提交前必须保证以下门禁全部通过（或直接运行 `make check`）：

```bash
cd web && npm test          # Node 原生测试运行器（106 项前端领域与 UI 逻辑测试）
cd web && npm run build     # tsc --noEmit && vite build（make build-web 自动保留 web/dist/.gitkeep）
cd server && cargo test     # Rust 单元与 SQLite 全量多租户集成测试（0 warning）
```

如需验证真实 PostgreSQL 引擎全量多租户套件：

```bash
cd server && TEST_DATABASE_URL="postgres://<user>:<pass>@<host>:5432/<test_db>" cargo test -- --ignored
```

提交信息遵循 Conventional Commits：`feat:`、`fix:`、`style:`、`docs:`、`refactor:`、`test:`、`chore:`。
