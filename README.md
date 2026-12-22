# Time Viewer

> **把待办放进真实的一天。**
> 跨平台、多用户隔离的自托管 Web 任务排程与番茄专注工作台。

![Version](https://img.shields.io/badge/version-1.0.0-286df2)
![Backend](https://img.shields.io/badge/backend-Rust%20%2B%20Axum-orange)
![Storage](https://img.shields.io/badge/storage-PostgreSQL%20%7C%20SQLite-10b981)
![Frontend](https://img.shields.io/badge/frontend-React%2018%20%2B%20Vite%20%2B%20TS-61dafb)
![License](https://img.shields.io/badge/license-MIT-blue)

---

## 核心特性（v1.0）

- **三态任务编织工作台**
  - **待安排（Pool）**：快速收集未定时间的任务，随时一键排入空档或直接拖拽至时间轴/月历。
  - **全天 / 多日（Flex）**：管理跨日事项，支持将单个子任务独立排入父任务日期范围内的具体时段。
  - **24 小时非独占时间轴（Timeline）**：支持重叠日程自动分列、拖拽移动、上下边缘拉伸改时长、空白处拖选新建，以及逾期任务避开冲突一键顺延与撤销。
- **智能快录与独立草稿箱**
  - 顶部单行支持解析日期（今天/明天/下周五/12月25日）、时间（`14:30`）、时长（`45m`/`1.5h`）、优先级（`#P1`/`#P2`）、全天（`#全天`）与标签（`#工作`）。
  - 详细新建弹窗支持关闭自动存草稿，从草稿提交时在单事务内转正并清理原草稿。
- **月历、农历与中国法定节假日**
  - 展示多日任务连续跨日条、农历与二十四节气、法定节假日「休 / 班」角标，内置 2026 基准数据并支持从 `NateScarlet/holiday-cn` 增量更新。
- **重复规则与历史快照保护**
  - 支持每天、法定工作日、每周多选、每月固定日、每年及自定义间隔；改规则或调整未来时间时自动冻结历史快照，历史记录不漂移。
- **多维看板与番茄专注**
  - 内置复盘洞察（完成率、趋势曲线、时段热力图、任务/标签分布）与未来安排负荷看板，支持导出 Markdown。
  - 服务端状态机驱动的番茄专注面板（含心流顺延与 Web Audio API 提示音），按用户隔离统计专注历史。
- **多用户隔离与便携备份**
  - 首位注册用户自动成为管理员，支持一次性邀请码注册与作废管理；每位用户拥有完全隔离的工作区。
  - 支持导出 `.tv-backup` 备份，并**兼容导入 Dayweave `.dayweave-backup` 备份文件**。
- **三套双明暗主题**：Skylight 天光云母、Coral 温润棉纸、Terrazzo 建筑暖纸，均支持浅色 / 暗色 / 跟随系统。

---

## 双存储架构（PostgreSQL & Per-User SQLite）

Time Viewer 1.0 后端由单一 Rust（Axum）二进制承载并内嵌编译后的前端静态资源，根据 `DATABASE_URL` 自动选择存储引擎：

| 存储模式 | 触发方式 | 多用户隔离方式 | 适用场景 |
| :--- | :--- | :--- | :--- |
| **PostgreSQL** | 设置 `DATABASE_URL=postgres://...` | `tv_*` 表前缀 + `(user_id, id)` 复合主键与复合外键约束 | 复用既有 PostgreSQL 基础设施、统一数据库备份与生产部署 |
| **Per-User SQLite** | 留空或设置 `STORAGE_DRIVER=sqlite` | `auth.sqlite3` + 每位用户独立 `users/<user_id>.sqlite3` 文件 | 零外部依赖开箱即用、轻量私有部署与本地开发 |

---

## 快速开始

### 方式一：Docker 单容器部署

```bash
cp .env.example .env
# 按需配置 DATABASE_URL（PostgreSQL）或留空使用挂载卷 SQLite

docker compose -f deploy/docker-compose.yml up -d --build
```

访问 `http://localhost:8080`，首次打开将引导注册首位管理员账号。

### 方式二：本地开发运行

需要 **Node.js 22+** 与 **Rust 1.88+**。

```bash
# 1. 安装前端依赖
cd web && npm ci

# 2. 启动 Rust 后端（默认监听 127.0.0.1:8080，使用 ./data SQLite）
make dev-server

# 3. 另开终端启动前端开发服务器（自动代理 /api 至 8080）
make dev-web
```

运行全量门禁测试（前端单测 + TypeScript 校验 + 前端构建 + Rust 集成测试）：

```bash
make check
```

如需运行 PostgreSQL 全量集成测试（需提供测试库连接串）：

```bash
cd server && TEST_DATABASE_URL="postgres://user:pass@127.0.0.1:5432/test_db" cargo test -- --ignored
```

---

## 迭代路线图

- **v1.0（当前）**：跨平台 Web 架构重构、Time Viewer 品牌重塑、Rust (Axum) + PostgreSQL/SQLite 双存储、多用户邀请制隔离、完整日程编织与番茄专注工作台。
- **后续版本规划**：移动端深度交互适配与 PWA、多端实时同步（SSE/WebSocket）、远程受鉴权 MCP 服务端、主动提醒推送（Web Push / Webhook / Bark）。

---

## 许可与开源致谢

本项目采用 [MIT License](./LICENSE)。

Time Viewer 1.0 的核心三态日程调度模型、时间轴交互、重复规则快照机制与视觉主题体系基于开源项目 **[haoyz629/dayweave](https://github.com/haoyz629/dayweave)**（今序，MIT License）重构并面向跨平台多用户 Web 场景重新架构。详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
