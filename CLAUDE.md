# CLAUDE.md — Time Viewer 1.0 项目研发章程

> 本文件与 [AGENTS.md](./AGENTS.md) 共同构成 **Time Viewer 1.0** 的权威工程约束；任何任务开始前必须先完整阅读 [AGENTS.md](./AGENTS.md)，需要深入设计细节时查阅 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

---

## 1. 核心架构基线

- **后端（`server/`）**：Rust（Edition 2021，MSRV `1.88`）+ `axum 0.8` + `tokio` + `sqlx 0.8`（PostgreSQL）+ `rusqlite 0.32`（bundled SQLite）+ `argon2` + `rust-embed`。
- **前端（`web/`）**：React 18 + Vite 5 + TypeScript（`strict: true`）+ Tiptap 3 + Mermaid 13 + 三套双明暗 OKLCH CSS Token 主题体系（`skylight` / `coral` / `terrazzo` × `light` / `dark`）。
- **双存储统一架构**：
  - **PostgreSQL**（`DATABASE_URL=postgres://...`）：启动自动执行幂等迁移 `server/migrations/pg/0001_init.sql` 与 `0002_upstream_parity.sql`，共 16 张 `tv_*` 表，用户业务表全部使用 `(user_id, id)`（或 `(user_id, key)`）复合主键与复合外键。
  - **Per-User SQLite**（默认或 `STORAGE_DRIVER=sqlite`）：`<DATA_DIR>/auth.sqlite3` 维护账号/会话/邀请码与公共节假日缓存，每位用户独占 `<DATA_DIR>/users/<user_id>.sqlite3`（WAL 模式）。
  - 两种引擎经 `server/src/storage/mod.rs` 对外暴露完全等价的契约。
- **单容器交付**：`deploy/Dockerfile` 三阶段构建（`node:22-bookworm-slim` → `rust:1.88-bookworm` → `debian:bookworm-slim`），将 `web/dist` 嵌入单一 Rust 二进制，非特权 `UID 10001` 运行，监听 `8080`，健康检查 `GET /api/v1/health`，支持 `APP_VERSION` 构建参数透传。
- **零桌面依赖**：严禁引入 Tauri、Electron、Win32/WinRT 或任何操作系统原生 GUI 绑定。

---

## 2. 不可违背红线

1. **严格多用户隔离**：
   - 首位注册用户经事务锁自动成为 `admin`，默认 `ALLOW_OPEN_REGISTER=false`（后续仅凭管理员签发的一次性 `TV-XXXX-XXXX-XXXX` 邀请码注册）。
   - 业务接口统一由 `AuthUser` / `AdminUser` 从 `tv_session` Cookie（`HttpOnly; SameSite=Lax`，生产默认 `Secure`，数据库仅存 SHA-256 哈希）解析 `user_id`，绝不信任前端传入用户 ID。
   - 内存态 `UserPomodoroRegistry` 与 `PendingBackupStore` 严格按 `user_id` 隔离；仅法定节假日数据为全站共享。
2. **界面一致性与平稳升级**：
   - 所有页面与弹层统一复用 `tokens.css` 令牌，严禁硬编码浅色值或未定义 CSS 变量；登录页顶栏不放主题切换控件，注册表单桌面端保持双列紧凑排版与左侧预览区等高。
   - 保留 `web/public/sw.js` 与 `web/public/registerSW.js` 自销毁垫片，确保旧 PWA 缓存平滑退出不白屏。
3. **MIT 开源合规与防泄露**：
   - 持续保留 [LICENSE](./LICENSE) 与 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 中的 Dayweave（MIT）上游版权声明。
   - 公开仓库**严禁**提交 `.env`、`deploy/deployment.md`、任何真实服务器地址、域名、端口、密钥或数据库文件；每次提交前须 `git status` 与 `git diff --cached` 复核。
   - 若本地存在被忽略的 `deploy/deployment.md`，执行服务器发布前必须先完整阅读并严格遵循其规范。

---

## 3. 语义化版本、流水线与提交门禁

- 版本号严格遵循 [SemVer 2.0.0](https://semver.org/lang/zh-CN/)，`server/Cargo.toml` 与 `web/package.json` 必须保持一致；
- `.github/workflows/release.yml` 按规则将 `main` 推送发布至 `:staging` 通道（`<X>.<Y+1>.0-dev.<YYYYMMDD>.<run>+<shortsha>`），将合法 `v*` SemVer 标签发布至 `:production` 通道并自动创建 GitHub Release；严禁在任何公开 workflow 中写入私有服务器地址或凭据。

提交前必须运行 `make check` 全部通过（且 `web/dist/.gitkeep` 保持洁净）：
- `cd web && npm test`（106 项前端单测）
- `cd web && npm run build`（`tsc --noEmit && vite build`）
- `cd server && cargo test`（Rust 单元与 SQLite 多租户集成测试；提供 `TEST_DATABASE_URL` 时可追加 `cargo test -- --ignored` 运行 PostgreSQL 全量套件）

Commit 遵循 Conventional Commits：`feat:`、`fix:`、`style:`、`docs:`、`refactor:`、`test:`、`chore:`。
