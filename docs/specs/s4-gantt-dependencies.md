# Micro-Spec: S4 — 旗舰甘特时间轴视图、待排期池拖拽与 DAG 前置依赖引擎

> **切片编号**：Slice 4（Phase 1 甘特图核心闭环 + Phase 2 甘特图进阶能力一次性端到端交付）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00005_item_dependencies.sql`；接口与字段契约见 `docs/openapi.yaml`。

---

## 1. 目标与范围

1. **事项前置依赖与 DAG 引擎（后端）**：
   - 新增 `item_dependencies` 表记录事项间前置关系（`finish_to_start` / `start_to_start` / `finish_to_finish`）。
   - 提供严格的 DAG 环检测（禁止自环与间接环），在创建依赖时拦截并返回 `409 DEPENDENCY_CYCLE`。
   - 提供排期与级联顺延接口 `POST /api/v1/items/{itemId}/reschedule`（支持 `dry_run` 预览受影响的后置任务及建议新时间，与 `cascade_dependents: true` 事务原子顺延）。
   - `GET /api/v1/items/{itemId}` 详情响应附带 `dependencies_in`（前置事项）与 `dependencies_out`（后置事项），支撑 L3 详情抽屉管理依赖。
2. **旗舰甘特时间轴视图（前端 `web/src/views/gantt/`）**：
   - **泳道分组与一键切换**：默认按「空间 / 项目」分泳道，支持一键切换按「负责人」分泳道，完全响应顶栏空间视角胶囊。
   - **侧边可折叠「待排期池」拖拽落定**：展示所有 `unscheduled` 或无明确日期的模糊时间条目；支持从待排期池拖拽到甘特图指定泳道与日期位置，自动落定起止时间（`time_precision = 'date_only'`，状态由 `unscheduled` 流转为 `todo`）并从待排期池移出。
   - **直接操作与多粒度缩放**：
     - 水平拖拽甘特条整体改期、拖拽左右边缘调整跨度、在详情或条内微调进度。
     - 支持 **日 / 周 / 月 / 季度** 四档时间粒度平滑切换；暖珊瑚红竖线实时标注「今天」并支持一键回中。
   - **层级、里程碑与依赖可视化**：
     - 支持有子任务的父事项折叠 / 展开子任务条。
     - `milestone` 类型以醒目菱形节点展示。
     - SVG 贝塞尔连线展示前置依赖，支持直接点击连线解除或通过交互创建依赖；拖拽前置任务造成后置冲突时自动弹出顺延预览提示（一键联动顺延或仅移动当前项）。
   - **协作成员忙闲热力条**：顶部可开关「成员忙闲热力条」，直观呈现自己与协作者每日任务负载，快速识别日程重叠与过载。
   - **三级渐进式信息披露**：L1 甘特条精简展示类型色标 + 标题 + 负责人头像；L2 悬浮轻浮窗展示优先级、子任务进度、等待对象与起止日期；L3 点击滑出详情抽屉（新增依赖管理区）。

---

## 2. 数据表与 API 契约变更清单

### 2.1 数据库迁移（`00005_item_dependencies.sql`）
- 新增 `item_dependencies` 表：
  - 字段：`id`、`from_item_id`（`ON DELETE CASCADE`）、`to_item_id`（`ON DELETE CASCADE`）、`relation`（`finish_to_start` / `start_to_start` / `finish_to_finish`）、`created_by`、`created_at`。
  - 约束：`CHECK (from_item_id <> to_item_id)`、`UNIQUE (from_item_id, to_item_id)`。
  - 索引：`idx_item_dependencies_from`、`idx_item_dependencies_to`。

### 2.2 OpenAPI 契约增量（`docs/openapi.yaml`）
- `GET /api/v1/dependencies`：列出当前用户可见的依赖边（支持 `scope`、`project_id` 过滤，**仅返回两端事项均对当前用户有成员权限的依赖**）。
- `POST /api/v1/dependencies`：创建前置依赖，校验两端权限、重复边与 DAG 无环。
- `DELETE /api/v1/dependencies/{dependencyId}`：解除前置依赖（校验两端权限）。
- `POST /api/v1/items/{itemId}/reschedule`：排期调整与级联顺延（支持 `dry_run` 预览与 `cascade_dependents` 原子提交）。
- 既有 `ItemDetail` 扩展 `dependencies_in` / `dependencies_out` 摘要列表。

---

## 3. 状态流转与关键边界条件（Edge Cases）

1. **严格空间隔离（铁律）**：
   - 创建/删除依赖必须验证当前用户对 `from_item_id` 与 `to_item_id` 所在项目均拥有 `project_members` 资格，任一侧越权一律返回 `404 NOT_FOUND`。
   - 列表查询与详情查询仅返回两端事项均对当前用户可见的依赖边，彻底杜绝通过跨项目依赖泄露私人事项标题。
   - 级联顺延只沿当前用户有权限的依赖边向下传播，绝不越权修改不可见事项。
2. **DAG 环检测与幂等性**：
   - 自环（`A -> A`）、直接双向环（`A -> B` 且已有 `B -> A`）、多跳环（`A -> B -> C` 时新增 `C -> A`）均返回 `409 DEPENDENCY_CYCLE`。
   - 重复创建相同 `(from_item_id, to_item_id)` 返回 `409 CONFLICT`。
3. **模糊时间拖入甘特图字段变化**：
   - 当待排期池中的 `status = 'unscheduled'` / `time_precision = 'fuzzy'` 事项被拖拽至某日 `D`：
     - `start_at` 设为当日 `09:00`（本地时区），`due_at` 设为当日 `18:00`（或跨 1 天）；
     - `time_precision` 转为 `date_only`；
     - `status` 若原为 `unscheduled` 则自动流转为 `todo`（保留其他状态如 `in_progress`/`waiting`）；
     - `fuzzy_time_label` 保留在 `ai_meta` 或字段中不破坏原始溯源，时间轴立即渲染条块。
4. **级联顺延语义**：
   - 仅当调整后的时间导致下游约束被打破（例如 `finish_to_start` 中 `pred.end > succ.start`）时才向后推移下游任务，保持下游任务原有跨度不变；前置任务提前时不强制拉回下游任务。
   - 若下游任务为未排期（无 `start_at` 且无 `due_at`）或已完成/已取消，则跳过顺延。
   - 里程碑（`milestone`）仅有单点 `due_at`（或 `start_at == due_at`），顺延后保持单点语义。

---

## 4. 测试用例清单与验收标准

### 4.1 后端严格 TDD
1. **DAG 环检测与级联顺延纯函数单测（`server/internal/item/dependency_test.go`）**：
   - 自环、2 节点环、3 节点环、菱形 DAG（合法无环）、断开分量。
   - 链式顺延（A -> B -> C）、菱形多前置取最大顺延（A -> B/C -> D）、提前移动不顺延、已完成/未排期下游跳过、里程碑单点顺延、`start_to_start` 与 `finish_to_finish` 关系顺延。
2. **真实 PostgreSQL 空间隔离与集成测试（`server/internal/httpx/s4_gantt_integration_test.go`）**：
   - 权限矩阵：Alice 尝试创建指向 Bob 私人事项的依赖返回 `404`；Bob 无法查看或删除 Alice 的依赖返回 `404`；共享项目内双人可协作创建/查看/删除依赖，但 Alice 将个人准备任务连向共享项目任务时，Bob 侧看不到该跨空间依赖。
   - 环检测 HTTP 集成：`A -> B -> C`，再尝试 `C -> A` 返回 `409 DEPENDENCY_CYCLE`。
   - 级联顺延集成：`dry_run: true` 返回预期顺延清单且 DB 不变更；`cascade_dependents: true` 事务原子更新多条事项。

### 4.2 前端纯函数严格 TDD（`web/src/lib/ganttUtils.test.ts`）
- 表驱动单测覆盖：日/周/月/季刻度像素映射与反算、跨月/闰年边界、拖拽整体移动与左右边缘缩放（含 `start <= due` 钳制）、待排期池过滤规则、泳道分组（项目/负责人 + 父子展开）、贝塞尔连线路径生成、成员每日忙闲负载统计。

### 4.3 自动化门禁、部署与浏览器验收
- `make sqlc-gen && make api-gen && make check` 全绿（含真实 PG 集成测试）。
- 按 `deploy/deployment.md` SOP B 部署至测试环境并清理构建缓存。
- Playwright 真实浏览器测试覆盖：切换 4 档粒度、切换项目/负责人泳道、展开子任务、开启忙闲热力条、从待排期池拖拽事项落定到甘特图、水平拖拽改期触发级联顺延确认弹窗、依赖管理与 L2/L3 交互，并输出带截图的功能说明文档 `docs/features/s4-gantt-timeline.md`。
