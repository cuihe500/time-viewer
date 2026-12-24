# Time Viewer 1.0 系统架构文档

本文档描述 **Time Viewer 1.0** 的当前架构设计、多用户隔离机制、双存储模型、REST API 契约、前端主题体系与单容器交付形态。

---

## 1. 总体架构

Time Viewer 1.0 采用**前后端一体单二进制（Single-Binary）**架构：前端由 React 18 + Vite 5 编译为静态产物 `web/dist`，在 Rust 编译阶段经 `rust-embed` 嵌入 `time-viewer` 二进制，由 Axum 0.8 统一对外提供 `/api/v1/*` JSON API 与 SPA 静态资源。

```text
Browser (Desktop / Mobile)
  │  HTTPS + HttpOnly Cookie (tv_session)
  ▼
time-viewer (Rust 1.88 / Axum 0.8, UID 10001, :8080)
  ├── webui.rs (rust-embed web/dist, SPA fallback, no-cache entry & sw.js shim)
  ├── api/* (AuthUser / AdminUser extractors, /api/v1/*)
  ├── pomodoro.rs (UserPomodoroRegistry: HashMap<user_id, UserTimer>)
  ├── backup.rs (PendingBackupStore: (user_id, token) + in-memory SQLite validator)
  └── storage/mod.rs (Unified Dual-Engine Storage Facade)
        ├── [PostgreSQL] PgStorage (sqlx PgPool)
        │     └── 14 tv_* tables, composite PK/FK (user_id, id)
        └── [SQLite]     SqliteStorage (rusqlite bundled, WAL)
              ├── <DATA_DIR>/auth.sqlite3          (users / sessions / invites / holidays)
              └── <DATA_DIR>/users/<user_id>.sqlite3 (per-user isolated workspace DB)
```

---

## 2. 认证、授权与多用户切割机制

### 2.1 身份与会话生命周期（`server/src/auth.rs`、`server/src/api/auth.rs`）
- **角色模型**：仅两级——`admin`（站点管理员）与 `member`（普通成员）。
- **首位管理员竞态安全选举**：注册事务通过锁串行化（PostgreSQL 使用 `pg_advisory_xact_lock(741852963)`，SQLite 使用写事务）；当用户表为空时，首位注册用户自动获得 `admin` 角色，此后注册一律为 `member`。
- **邀请制准入**：默认 `ALLOW_OPEN_REGISTER=false`，非首位注册必须提供管理员签发的一次性邀请码（格式 `TV-XXXX-XXXX-XXXX`）。核销在事务内锁定行（PG `SELECT ... FOR UPDATE`），校验未撤销、未使用、未过期后原子标记 `used_by` / `used_at`。
- **密码与令牌安全**：
  - 密码采用 Argon2id（独立随机盐）哈希存储。
  - 登录/注册签发 32 字节加密随机不透明令牌，通过 `tv_session` Cookie（`Path=/; HttpOnly; SameSite=Lax`，`APP_ENV=production` 默认启用 `Secure`）返回；数据库仅存令牌 SHA-256 哈希。
  - 登出返回 `204 No Content` 并删除服务端会话记录；修改密码后同步撤销该用户既有会话。
- **服务端强制身份提取**：所有业务路由通过 `AuthUser` 提取器解析 `user_id`，管理路由通过 `AdminUser` 校验 `role == "admin"`，完全不接受客户端传递任何用户标识。

### 2.2 双存储租户隔离
1. **PostgreSQL 模式**（`server/migrations/pg/0001_init.sql`、`0002_upstream_parity.sql`、`server/src/storage/pg.rs`、`pg_notes.rs`、`pg_recurring.rs`）：
   - 启动时在事务内幂等执行 16 张 `tv_*` 表建表与增量迁移并登记 `tv_schema_migrations (version = 1, 2)`，无需超权角色或扩展。
   - **认证与站点元数据表（4 张）**：`tv_schema_migrations`、`tv_users`、`tv_sessions`、`tv_invite_codes`。
   - **全站共享节假日表（2 张）**：`tv_holiday_calendar_years`、`tv_holiday_calendar_metadata`。
   - **用户独占业务表（10 张）**：`tv_tags`、`tv_tasks`、`tv_task_subtasks`、`tv_drafts`、`tv_note_groups`、`tv_notes`、`tv_recurring_rules`、`tv_recurring_occurrences`、`tv_pomodoro_sessions`、`tv_ui_settings`。
   - 上述 10 张表全部以 **`(user_id, id)`**（`tv_ui_settings` 为 `(user_id, key)`）作为复合主键，子表通过复合外键（如 `(user_id, task_id) REFERENCES tv_tasks(user_id, id)`、`(user_id, rule_id) REFERENCES tv_recurring_rules(user_id, id)`）在数据库约束层彻底杜绝跨租户关联，同时允许不同用户独立拥有相同默认 ID 或导入相同备份文件而不冲突。
2. **Per-User SQLite 模式**（`server/src/storage/sqlite_auth.rs`、`sqlite_workspace.rs`）：
   - `<DATA_DIR>/auth.sqlite3` 仅存放账号、会话、邀请码与共享节假日缓存。
   - 每位用户首次访问工作区时按需打开独立库文件 `<DATA_DIR>/users/<user_id>.sqlite3`（WAL + `foreign_keys = ON`），实现文件级物理隔离。

### 2.3 运行态内存隔离与共享边界
- **番茄钟状态机（`UserPomodoroRegistry`）**：按 `HashMap<Uuid, Arc<Mutex<UserTimer>>>` 为每位用户独立维护运行、暂停、宽限与心流状态，支持多标签页同步。
- **备份预览缓存（`PendingBackupStore`）**：按 `(user_id, token)` 绑定一次待恢复快照，导入前先在内存 SQLite 中按完整外键与领域约束验证，恢复时仅替换当前用户自己的业务数据。
- **共享 vs 独占边界**：
  - **全站共享**：仅法定节假日日历基线（内置 2026 JSON）与增量刷新缓存。
  - **用户严格独占**：标签、任务、子任务、草稿、重复规则与实例、番茄钟运行态与统计历史、界面/主题/快捷键偏好、工作区备份导出与恢复。管理员仅能管理用户列表与邀请码，不可查看或修改其他成员的工作区内容。

---

## 3. REST API 路由总览（`server/src/api/mod.rs`）

所有业务接口均挂载在 `/api/v1` 前缀下，除健康检查与认证入口外均受 `AuthUser` 保护：

| 模块 | 路由 | 鉴权 | 说明 |
|---|---|---|---|
| **健康检查** | `GET /api/v1/health` | 匿名 | 检查数据库连通性，返回 `status`、`version`、`storage`、`database` |
| **认证与个人** | `GET /api/v1/auth/status`、`POST /api/v1/auth/{register,login,logout}`、`GET\|PATCH /api/v1/auth/me`、`POST /api/v1/auth/password` | 入口匿名 / 其余 `AuthUser` | 初始化检测、注册/登录/登出、修改昵称与密码 |
| **管理员** | `GET /api/v1/admin/users`、`GET\|POST /api/v1/admin/invites`、`DELETE /api/v1/admin/invites/{code}` | `AdminUser` | 成员列表、签发与撤销一次性邀请码 |
| **工作区与偏好** | `GET /api/v1/workspace`、`PUT /api/v1/settings/{key}` | `AuthUser` | 获取工作区快照（含默认种子初始化）、持久化 UI/番茄偏好 |
| **标签与任务** | `POST /api/v1/tags`、`PUT\|DELETE /api/v1/tags/{id}`、`POST /api/v1/tasks`、`POST /api/v1/tasks/schedules`、`PUT\|DELETE /api/v1/tasks/{id}`、`POST /api/v1/tasks/{id}/{cancel,undo-cancel,restart}`、`POST /api/v1/tasks/undo-restart` | `AuthUser` | 二级层级标签管理、三态任务 CRUD、取消/重启与撤销、批量顺延与软删除 |
| **子任务** | `PATCH /api/v1/tasks/{task_id}/subtasks/{subtask_id}/done`、`PUT /api/v1/tasks/{task_id}/subtasks/{subtask_id}/schedule` | `AuthUser` | 子任务完成态切换、父子联动自动完成与精准恢复、独立时间轴排程与冲突校验 |
| **便签与分组** | `POST /api/v1/note-groups`、`PUT /api/v1/note-groups/reorder`、`PUT\|DELETE /api/v1/note-groups/{id}`、`POST /api/v1/notes`、`PUT\|DELETE /api/v1/notes/{id}`、`POST /api/v1/notes/{id}/append`、`PATCH /api/v1/notes/{id}/group` | `AuthUser` | 便签分组管理与排序、富文本 Markdown/Mermaid 便签 CRUD、快速追加与分组移动 |
| **回收站与草稿** | `DELETE /api/v1/trash?kind=task\|note`、`DELETE /api/v1/trash/{id}`、`POST /api/v1/trash/{id}/restore`、`DELETE /api/v1/trash/notes/{id}`、`POST /api/v1/trash/notes/{id}/restore`、`PUT /api/v1/drafts`、`DELETE /api/v1/drafts/{id}` | `AuthUser` | 30 天任务/便签分类回收站清理与恢复、草稿保存与单事务转正 |
| **重复日程** | `POST /api/v1/recurring/rules`、`PUT /api/v1/recurring/rules/{id}`、`PATCH .../toggle`、`POST .../{archive,restore}`、`GET /api/v1/recurring/occurrences`、`POST /api/v1/recurring/occurrences/{state,subtask-done,reschedule,postpone,undo-postpone}` | `AuthUser` | 重复规则生命周期、区间展开、`this_and_future` 历史快照冻结、顺延与撤销 |
| **番茄专注** | `GET /api/v1/pomodoro/state`、`POST /api/v1/pomodoro/{start,toggle,pause,resume,reset,skip,add-minutes,enter-flow,finish-flow,hold-grace,bind,history}`、`PUT /api/v1/pomodoro/settings`、`GET /api/v1/pomodoro/stats/{daily,targets}` | `AuthUser` | 状态机控制、心流、目标绑定、日/目标统计与专注历史查询 |
| **节假日** | `GET /api/v1/holidays`、`POST /api/v1/holidays/refresh` | `AuthUser` | 返回法定节假日快照并按需从 `holiday-cn` 增量更新 |
| **便携备份** | `GET /api/v1/backup/export`、`POST /api/v1/backup/{preview,restore,cancel}` | `AuthUser` | 导出 `.tv-backup`（`format: "time-viewer-workspace"`），预览与恢复同时兼容 `.dayweave-backup`（`format: "dayweave-workspace"`），上限 64 MiB |

---

## 4. 前端架构与视觉体系（`web/`）

- **入口编排（`web/src/main.tsx`）**：
  - 首屏通过 `web/public/theme-boot.js` 在脚本执行前从 `localStorage["timeviewer.theme_boot"]` 写入 `html[data-style]` 与 `html[data-theme]`，消除闪烁。
  - 启动时主动注销遗留 Service Worker 并清理过期 `CacheStorage`，随后请求 `/api/v1/auth/status` 分流至 `AuthGate` 或主工作台 `App`，并监听全局 `401` 事件平滑退回登录态。
- **三套双明暗 OKLCH 主题（`web/src/styles/tokens.css`）**：
  - `skylight`（天光云母，宝石蓝主色）
  - `coral`（温润棉纸，柔圆角与暖珊瑚专注色）
  - `terrazzo`（建筑暖纸，0px 直角、2px 墨框、硬偏移阴影与单一砖红信号）
  - 均完整支持 `light` / `dark` / `system`（跟随系统）。
- **登录与注册壳（`web/src/components/AuthGate.tsx`、`web/src/styles/web.css`）**：
  - 复用主界面 `.win-app` 背景与 48px 极简 `.dw-titlebar`（仅品牌标识，不展示冗余主题切换控件）。
  - 桌面端双栏布局：左侧镜像展示当日北京时间、农历/节气、OKLCH 矿物色时间轴样例与「当日进度」条；右侧采用主界面同款滑动分段器与表单控件，注册表单采用双列紧凑排版，登录与注册视图高度保持一致无跳动；窄屏自动收敛为单栏可滚动卡片。
- **静态资源缓存与旧 PWA 退场机制（`server/src/webui.rs`、`web/public/`）**：
  - `/assets/*` 返回 `Cache-Control: public, max-age=31536000, immutable`。
  - `index.html`、`sw.js`、`registerSW.js`、`manifest.webmanifest` 统一返回 `Cache-Control: no-cache` 与精确 MIME（`text/javascript; charset=utf-8`、`application/manifest+json; charset=utf-8`）。
  - `web/public/sw.js` 为自销毁 Service Worker（`skipWaiting` → 清空 `CacheStorage` → `unregister` → `client.navigate` 自动刷新），确保曾安装旧版 PWA 的浏览器访问同源域名时自动完成退场并加载 1.0。

---

## 5. 配置与单容器构建

### 5.1 环境变量（`server/src/config.rs`）

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `APP_ENV` | `development` | 设为 `production` 时默认开启 `COOKIE_SECURE=true` |
| `APP_HOST` / `APP_PORT` | `0.0.0.0` / `8080` | 服务监听地址与端口 |
| `APP_VERSION` | 编译期 `APP_VERSION` 或 `1.0.0` | 健康检查接口返回的版本标识 |
| `STORAGE_DRIVER` | 自动识别 | 可选 `postgres` / `sqlite`；留空时依据 `DATABASE_URL` 协议判断 |
| `DATABASE_URL` | 无 | `postgres://...` 启用 PostgreSQL；`sqlite://...` 或留空启用 Per-User SQLite |
| `DATA_DIR` | `./data` | SQLite 模式下的数据根目录 |
| `ALLOW_OPEN_REGISTER` | `false` | 是否允许无邀请码开放注册（不建议在公网开启） |
| `COOKIE_SECURE` | 跟随 `APP_ENV` | `tv_session` Cookie 是否带 `Secure` 标志 |
| `SESSION_TTL_DAYS` | `30` | 会话有效期（天，钳制在 `1..=365`） |
| `TZ` | `Asia/Shanghai` | 容器运行期时区 |

### 5.2 Docker 多阶段构建（`deploy/Dockerfile`）
1. **`web-builder`（`node:22-bookworm-slim`）**：执行 `npm ci && npm run build` 产出 `web/dist`。
2. **`server-builder`（`rust:1.88-bookworm`）**：注入 `ARG APP_VERSION`，复制 `data/`、`web/dist` 与 `server/`，执行 `cargo build --release --locked --bin time-viewer`。
3. **`runtime`（`debian:bookworm-slim`）**：安装 `ca-certificates`、`tzdata`、`curl`，创建 `UID/GID 10001` 非特权用户，透传 `APP_VERSION` 环境变量，仅拷贝单二进制 `/app/time-viewer` 并内置 `HEALTHCHECK`。

### 5.3 CI/CD 与 SemVer 2.0.0 发布流水线（`.github/workflows/`）
1. **`ci.yml`**：PR 至 `main` 时校验 `Cargo.toml` / `package.json` 的 SemVer 一致性，并运行前端 61 项单测、TypeScript 构建与 Rust 集成测试。
2. **`release.yml`**：
   - `verify` 作业在 `ubuntu-24.04` 校验 SemVer 2.0.0 合规性、计算通道与版本号并执行全量测试。
   - `publish` 作业在原生 ARM64 Runner（`ubuntu-24.04-arm`）构建 `linux/arm64` 单架构镜像，写入 `org.opencontainers.image.version`、`io.timeviewer.channel` 与 `io.timeviewer.immutable_tag` 等 OCI 标签，推送不可变 SemVer 标签与通道指针（`main` → `:staging`；`v*` 标签 → `:production`，正式版另推 `:latest` 并自动创建 GitHub Release）。
   - 下游运行节点采用零入站密钥拉取式 GitOps 轻量检查通道摘要，解析不可变 SemVer 标签并按 `<image>:<immutable_tag>@<digest>` 锁定部署，健康检查失败自动回滚。
