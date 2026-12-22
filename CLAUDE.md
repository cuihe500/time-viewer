# CLAUDE.md — Time Viewer 1.0 项目研发章程与架构约束

本项目 **Time Viewer** 是一款跨平台、多用户隔离的自托管 Web 日程编织与专注工作台。
任何参与本项目的开发者与 AI 助手，在设计、编码、重构与部署时必须严格遵守本章程。

---

## 1. 技术栈与架构红线

- **后端（`server/`）**：Rust（2021 edition，MSRV 1.88）+ `axum` 0.8 + `tokio` + `sqlx`（PostgreSQL）+ `rusqlite`（bundled SQLite）+ `argon2` + `rust-embed`。
- **前端（`web/`）**：React 18 + Vite 5 + TypeScript (`strict: true`) + 原生 CSS Token 主题体系（Skylight / Coral / Terrazzo × 浅色 / 暗色）。
- **双存储引擎统一架构**：
  - **PostgreSQL 模式**（`DATABASE_URL=postgres://...`）：启动时自动执行 `server/migrations/pg/` 幂等迁移；所有业务表使用 `tv_*` 前缀与 `(user_id, id)` 复合主键及复合外键，在数据库约束层保证多用户租户绝对隔离。
  - **SQLite 模式**（默认或 `DATABASE_URL=sqlite://...`）：`<DATA_DIR>/auth.sqlite3` 维护账号/会话/邀请码与共享节假日缓存，每位用户拥有物理隔离的 `<DATA_DIR>/users/<user_id>.sqlite3` 工作区数据库（WAL 模式）。
  - 两种引擎通过 `server/src/storage/mod.rs` 的统一门面提供完全等价的事务语义与接口契约。
- **单容器交付形态**：前端构建产物 `web/dist` 通过 `rust-embed` 内嵌于单一 Rust 二进制中，生产容器运行于非特权用户 `UID 10001`，默认监听 `8080`，健康检查端点 `GET /api/v1/health`。
- **禁止引入桌面平台依赖**：严禁重新引入 Tauri、Electron、Win32/WinRT 或任何操作系统原生 GUI 绑定。

---

## 2. 安全、多用户隔离与开源合规红线

1. **严格租户隔离（铁律）**：
   - 首位注册用户自动成为管理员（`admin`）；默认 `ALLOW_OPEN_REGISTER=false`，后续用户必须凭管理员签发且未作废、未过期的一次性邀请码注册。
   - 所有业务接口均由 `AuthUser` Extractor 强制鉴权（HttpOnly SameSite=Lax Cookie + 数据库存储 SHA-256 令牌哈希）；管理员接口由 `AdminUser` 校验。
   - PostgreSQL 模式下每条业务 SQL 必须绑定当前鉴权 `user_id`；SQLite 模式下严格访问对应 `<user_id>.sqlite3` 文件。
2. **MIT 协议与上游版权合规**：
   - 本项目基于 `haoyz629/dayweave`（MIT License）的核心领域模型与界面交互进行 Web 重构，必须持续保留 `LICENSE` 与 `THIRD_PARTY_NOTICES.md` 中的上游版权声明。
3. **公共仓库防泄露红线**：
   - 本项目为公共 Git 仓库，**严禁**提交 `.env`、`deploy/deployment.md`、密钥、数据库文件或任何私有服务器 IP、域名拓扑与凭据路径；每次提交前必须执行 `git status` 与 `git diff --cached` 复核。
   - 若本地存在被忽略的私有部署方案 `deploy/deployment.md`，执行测试或生产环境发布前必须先完整阅读并严格遵循其规范。

---

## 3. 交付与提交门禁

每次提交前必须通过 `make check`：
- 前端单测：`cd web && npm test`
- 前端类型检查与构建：`cd web && npm run build`（`tsc --noEmit && vite build`）
- 后端测试：`cd server && cargo test`（配置 `TEST_DATABASE_URL` 时可同时运行 PostgreSQL 集成测试：`cargo test -- --ignored`）

Commit 遵循 Conventional Commits：`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`。
