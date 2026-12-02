# Micro-Spec: S1 — 轻量账号鉴权与个人/共同项目空间隔离

> **切片编号**：Slice 1（Phase 1 MVP 底座）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00002_auth_and_projects.sql`；接口与字段契约见 `docs/openapi.yaml`（本文档仅约束边界、状态流转与验证标准，不重复抄写字段定义）。

---

## 1. 目标与范围

1. **轻量账号鉴权**：支持首账号初始化为管理员、私有部署默认关闭公开注册（凭一次性系统邀请码注册）、用户名密码登录/登出、基于数据库的 `HttpOnly` Cookie 会话（天然兼容后续 SSE 实时连接，无需 Redis）。
2. **双层空间模型**：注册自动创建默认「个人日常」私密空间；支持创建多个个人/共同项目、通过项目邀请码加入共同项目、成员查看与退出/移除。
3. **空间隔离铁律落地**：所有项目 API 在服务端基于已鉴权 `user_id` 经 `project_members` 强制校验成员资格与角色，并用真实 PostgreSQL 集成测试锁死权限矩阵。
4. **前端闭环接入**：未登录引导页（初始化/登录/受邀注册）+ `AppShell` 顶栏真实空间视角切换 + 侧边栏「我的项目 / 共同项目」与邀请码管理弹窗 + 用户菜单（含管理员邀请码生成、登出）。

---

## 2. 数据表与 API 契约变更清单

### 2.1 数据库迁移（`00002_auth_and_projects.sql`）
新增 5 张核心表（均使用 `UUID` 主键与 `TIMESTAMPTZ`）：
- `users`：账号基础信息、角色（`admin` / `member`）、bcrypt 密码哈希与个性化偏好。
- `user_sessions`：服务端会话表（存储随机令牌 SHA-256 哈希、过期时间与活跃时间，支持即时登出吊销）。
- `system_invites`：管理员签发的一次性系统注册邀请码（带过期时间与消费归属）。
- `projects`：个人与共同项目实体（`is_shared`、`is_default`、`owner_id`、共同项目专属 `invite_code`）。
- `project_members`：项目成员与角色关联表（`owner` / `editor`；个人项目同样写入 owner 记录，统一所有下游资源的 SQL 权限校验路径）。

### 2.2 OpenAPI 契约增量（`docs/openapi.yaml`）
- **Auth（公开与会话）**：
  - `GET /api/v1/auth/status`：返回系统是否已初始化、是否开放公开注册。
  - `POST /api/v1/auth/register`：首用户免邀请码成为 `admin`；后续需有效系统邀请码（除非 `ALLOW_OPEN_REGISTER=true`）；事务内自动创建默认个人空间并签发会话 Cookie。
  - `POST /api/v1/auth/login`：校验凭据并签发会话 Cookie。
  - `POST /api/v1/auth/logout`：吊销当前会话并清除 Cookie。
  - `GET /api/v1/auth/me`：获取当前登录用户信息。
  - `GET /api/v1/auth/invites` & `POST /api/v1/auth/invites`：管理员查看与签发一次性系统注册邀请码。
- **Projects（均需登录鉴权）**：
  - `GET /api/v1/projects`：列出当前用户所属的个人项目与共同项目（附当前用户角色与成员摘要）。
  - `POST /api/v1/projects`：新建个人或共同项目（共同项目自动生成邀请码）。
  - `GET /api/v1/projects/{projectId}`：获取单个项目详情与成员列表。
  - `PATCH /api/v1/projects/{projectId}`：更新项目元信息（仅 `owner`）。
  - `DELETE /api/v1/projects/{projectId}`：删除项目（仅 `owner`，默认个人项目禁止删除）。
  - `POST /api/v1/projects/{projectId}/invite-code/rotate`：重置共同项目邀请码（仅 `owner`）。
  - `POST /api/v1/projects/join`：凭邀请码加入共同项目（幂等）。
  - `DELETE /api/v1/projects/{projectId}/members/{userId}`：`owner` 移除他人，或 `editor` 主动退出（`owner` 不可移除自己）。

### 2.3 配置增量（`server/internal/config`）
- 新增 `ALLOW_OPEN_REGISTER`（默认 `false`）与 `SESSION_TTL_HOURS`（默认 `720`，即 30 天）。

---

## 3. 状态流转与关键边界条件（Edge Cases）

1. **首账号初始化并发安全**：在事务内使用 PostgreSQL 事务级 Advisory Lock 序列化首次注册检查，确保并发下仅第一个账号免邀请码成为 `admin`，第二个请求必须提供邀请码。
2. **邀请码原子消费**：系统注册邀请码采用单条 `UPDATE ... WHERE code = $1 AND used_by IS NULL AND expires_at > NOW() RETURNING id` 原子核销，杜绝并发双花。
3. **防探测权限错误语义**：
   - 未登录或会话过期/已吊销：统一 `401 UNAUTHORIZED`。
   - 非项目成员访问或操作他人私密/共同项目：统一 `404 NOT_FOUND`（不泄露项目是否存在）。
   - 已是共同项目 `editor`，但尝试执行 `owner` 专属操作（编辑项目配置、删除项目、重置邀请码、移除其他成员）：返回 `403 FORBIDDEN`。
4. **个人空间硬约束**：
   - `is_shared = false` 的项目严禁生成/重置邀请码，也不允许任何外部用户通过 `join` 加入（返回 `400 INVALID_REQUEST`）。
   - `is_default = true` 的默认个人空间严禁删除（返回 `400 INVALID_REQUEST`）。
5. **加入共同项目幂等性**：已是该项目成员的用户再次提交同一个 `invite_code`，直接返回 `200` 与项目信息，不重复插表报错。
6. **Cookie 安全属性**：一律 `HttpOnly`、`Path=/`、`SameSite=Lax`；`APP_ENV=production` 时默认开启 `Secure`（可通过 `COOKIE_SECURE=false` 在纯内网 HTTP 调试时显式覆盖）。
7. **输入归一化与弱口令拦截**：`username` 统一 trim + 小写（3~32 位字母/数字/下划线/连字符）；密码至少 8 位；登录失败统一返回模糊提示（不区分用户名不存在或密码错误）。

---

## 4. 测试用例清单（严格 TDD）与验收标准

### 4.1 后端真实 PostgreSQL 权限矩阵集成测试（必过）
1. **初始化与受控注册**：空库首个注册自动成为 `admin` 并拥有默认「个人日常」空间；第二个用户无邀请码注册返回 `403`；凭管理员签发的邀请码可成功注册为 `member`；同一邀请码二次使用返回 `400`；过期邀请码返回 `400`。
2. **会话生命周期**：登录获得 `HttpOnly` Cookie 后可访问 `/auth/me` 与 `/projects`；登出后携带旧 Cookie 请求返回 `401`；篡改 Cookie 返回 `401`。
3. **私密空间越权拦截矩阵**：用户 B 对用户 A 的个人空间执行列表、查看、更新、删除、重置邀请码，列表结果中完全不可见，单资源接口一律返回 `404`。
4. **共同项目隔离与角色矩阵**：
   - 用户 A 创建共同项目并拿到邀请码 → 非成员用户 C 访问该项目返回 `404`。
   - 用户 B 凭邀请码加入成为 `editor`（重复加入幂等）→ 用户 B 可见该项目；用户 B 尝试 `PATCH` / `DELETE` / `rotate` / 移除用户 A 均返回 `403`。
   - 用户 A 重置邀请码后，旧邀请码失效、新邀请码生效。
   - 用户 B 主动退出后失去访问权限（再次查看返回 `404`）。
5. **硬约束保护**：尝试删除默认个人空间返回 `400`；尝试对个人空间重置邀请码返回 `400`；非管理员尝试创建系统邀请码返回 `403`。

### 4.2 自动化门禁与交互验收
- `make sqlc-gen && make api-gen && make check` 全部通过（零 `any`、零 `go vet` 告警）。
- 真实 PG 集成测试全部通过。
- 前端端到端手工路径闭环：首账号注册 → 生成邀请码 → 换号受邀注册 → 创建共同项目并邀请加入 → 顶栏切换「全部 / 个人 / 共同项目」视角 → 退出与重新登录。
