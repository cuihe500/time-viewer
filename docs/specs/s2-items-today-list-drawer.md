# Micro-Spec: S2 — 统一事项 `items` 核心闭环、今日聚焦、多维清单与 L3 详情抽屉

> **切片编号**：Slice 2（Phase 1 MVP 核心业务底座）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00003_items_and_comments.sql`；接口与字段契约见 `docs/openapi.yaml`（本文档仅约束范围、状态流转、边界条件与测试标准，不重复抄写字段定义）。

---

## 1. 目标与范围

1. **统一事项模型与严格空间隔离**：建立 6 大视图共享的 `items` 与 `item_comments` 数据库与服务层，所有读写与批量操作均在服务端 SQL 层通过 `project_members` 校验成员资格。
2. **完整 CRUD、子任务、备注与批量整理 API**：支持多条件筛选、顶层事项子任务计数聚合、单条详情（含子任务与备注）、三态部分更新（区分未传与显式置空）、批量操作（改状态/改期/移动空间/删除）。
3. **L3 侧滑详情抽屉（全局共享）**：在任意视图点击事项均可滑出全量编辑抽屉，管理时间粒度（含模糊时间）、子任务清单、等待对象、标签、进度、原始溯源折叠区与轻量备注互动。
4. **两大高频视图落地**：
   - **今日聚焦（`TodayView`）**：暖心问候 + 单行极速录入 + 今日时间轴 + 今日必做焦点任务（逾期/今日/星标，乐观打勾）+ 等待跟进提醒 + 共同项目动态卡片。
   - **多维清单（`ListView`）**：多条件组合过滤 + 排序 + 多选批量改状态/改期/移动项目/删除。

---

## 2. 数据表与 API 契约变更清单

### 2.1 数据库迁移（`00003_items_and_comments.sql`）
- 新增 `items` 表：统一承载 6 类事项（`task` / `event` / `followup` / `memo` / `recurring` / `milestone`），支持自引用 `parent_id`（级联删除子任务）、`time_precision` + `fuzzy_time_label`、星标 `is_starred`、等待对象 `waiting_for`、标签与 `ai_meta` JSONB，以及为 Slice 3 预留的可空 `capture_id`。
- 新增 `item_comments` 表：轻量备注区，关联 `item_id`（随事项级联删除）与 `author_id`。

### 2.2 OpenAPI 契约增量（`docs/openapi.yaml`）
- `GET /api/v1/items`：支持按 `scope`、`project_id`、`type`、`status`、`priority`、`assignee_id`、`time_precision`、`starred`、`tag`、`q`、`include_subtasks`、`sort_by`、`sort_order` 筛选。
- `POST /api/v1/items`：创建事项或子任务（未指定 `project_id` 时默认落入当前用户默认个人空间）。
- `POST /api/v1/items/batch`：原子事务批量更新（状态/排期/移动空间）或批量删除（单次上限 100 条）。
- `GET /api/v1/items/{itemId}`：获取事项全量详情（含 `subtasks` 与 `comments`）。
- `PATCH /api/v1/items/{itemId}`：部分更新事项字段（支持显式 `null` 清空可空字段）。
- `DELETE /api/v1/items/{itemId}`：删除事项及其级联子任务。
- `POST /api/v1/items/{itemId}/comments`：添加备注。
- `DELETE /api/v1/items/{itemId}/comments/{commentId}`：删除备注。

---

## 3. 状态流转与关键边界条件（Edge Cases）

1. **严格空间隔离与防探测**：
   - 任何单资源读写（`GET`/`PATCH`/`DELETE` 事项、添加/删除备注）对非项目成员一律返回 `404 NOT_FOUND`。
   - 列表查询传入非成员 `project_id` 时返回空列表（或严格受 `project_members` 过滤，绝不泄露他人私密或共同项目数据）。
   - 批量操作中包含任意无权访问的 `item_id` 时，整批回滚并返回 `404 NOT_FOUND`。
2. **创建与移动空间边界**：
   - 创建时若同时指定 `parent_id` 与 `project_id`，要求父任务必须存在且同属该 `project_id`；若仅指定 `parent_id`，则自动继承父任务的 `project_id`。
   - **子任务层级上限为 1 层**：禁止为子任务继续创建下级子任务（`parent.parent_id != nil` 返回 `400 INVALID_REQUEST`）。
   - 移动顶层事项到新项目：需校验用户同时具备源项目与目标项目成员资格；事务内连同其所有子任务一并迁入目标项目；若原 `assignee_id` 非目标项目成员，自动置空 `assignee_id`。
   - 禁止单独将子任务移动到与父任务不同的项目（返回 `400 INVALID_REQUEST`）。
3. **负责人与时间字段约束**：
   - `assignee_id` 非空时必须为目标项目的成员，否则返回 `400 INVALID_REQUEST`。
   - `start_at` 与 `due_at` 均非空时必须满足 `start_at <= due_at`，否则返回 `400 INVALID_REQUEST`。
   - `time_precision = 'fuzzy'` 时允许 `start_at` 与 `due_at` 为空，保留 `fuzzy_time_label`，绝不强行编造截止时间。
4. **默认状态与完成态联动**：
   - 创建事项未显式指定 `status` 时：`followup` 默认 `waiting`；无具体时间（`time_precision` 为 `fuzzy` 或 `none` 且起止时间为空）的 `task` / `event` / `milestone` 默认 `unscheduled`；其余默认 `todo`。
   - 状态切至 `done` 时自动写入 `completed_at = NOW()`，且未显式指定 `progress` 时自动置为 `100`。
   - 状态从 `done` 切回未完成态时清空 `completed_at = NULL`，且未显式指定 `progress` 且原进度为 `100` 时重置为 `0`。
5. **删除父任务策略**：
   - 删除父任务时，数据库通过 `ON DELETE CASCADE` 级联删除其全部子任务与备注；前端删除含子任务的事项前明确告知受影响子任务数量。
6. **备注删除权限**：
   - 项目内任意成员（`owner`/`editor`）均可发表备注；删除备注仅允许**备注作者本人**或**项目 Owner**，其他项目成员尝试删除返回 `403 FORBIDDEN`，非成员返回 `404 NOT_FOUND`。

---

## 4. 测试用例清单与验收标准

### 4.1 后端真实 PostgreSQL 集成测试（`s2_items_integration_test.go`，严格 TDD）
1. **私密空间事项隔离矩阵**：Alice 在个人空间创建事项与子任务 → Bob 列表不可见，对 Alice 事项执行 `GET`/`PATCH`/`DELETE`/添加备注/以 Alice 事项为 `parent_id` 创建子任务/批量操作一律返回 `404`。
2. **共同项目协作与越权边界**：
   - Alice 与 Bob 同属共同项目，Charlie 为非成员。
   - Alice 创建事项并指派给 Bob；Bob 可查看、更新状态/进度、添加子任务与备注；尝试指派给非成员 Charlie 返回 `400`。
   - Charlie 访问该共同项目事项一律返回 `404`。
   - Bob 不可删除 Alice 的备注（`403`），Owner Alice 可删除 Bob 的备注（`204`）。
3. **层级与状态边界**：
   - 禁止二级嵌套子任务（`400`）；禁止跨项目挂子任务（`400` / `404`）。
   - 模糊时间事项自动落 `unscheduled`，保留 `fuzzy_time_label`；`start_at > due_at` 返回 `400`。
   - 状态切 `done` 自动记录 `completed_at` 与 `progress=100`；撤销完成清空 `completed_at`。
   - 显式 `PATCH` 传 `null` 可清空 `assignee_id` 与 `due_at`。
   - 移动顶层事项从共同项目到个人项目：子任务跟随迁移，非个人空间成员的 `assignee_id` 自动置空；单独移动子任务被拒（`400`）。
   - 删除父任务级联删除子任务与备注。
4. **多条件筛选与批量操作**：
   - 按 `scope`（`personal`/`shared`/`all`）、`type`、`status`、`time_precision`、`starred`、`q` 组合过滤结果准确。
   - 批量改状态、批量改期、批量移动项目、批量删除生效；批量包含无权限事项整批失败回滚（`404`）。

### 4.2 前端纯函数单测与自动化门禁
- 前端纯函数单测（Vitest）：今日聚焦分组归类逻辑（逾期/今日/星标/日程流/等待跟进）、时间格式化与相对日期标签、批量改期时间计算。
- 全量门禁：`make sqlc-gen && make api-gen && make check` 全部通过（零 `any`、零 `go vet` 警告、全部单测与集成测试绿灯）。
