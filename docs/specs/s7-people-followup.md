# Micro-Spec: S7 — 人物与跟进视角（People & Follow-up）、别名合并与 AI 人物归一化

> **切片编号**：Slice 7（Phase 2 六大视图全部收齐）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00007_people_and_relations.sql`；接口与字段契约见 `docs/openapi.yaml`。

---

## 1. 目标与范围

1. **人物实体与关系管理（`people` + `item_people`）**：
   - 每位用户独立维护个人视角下的人物档案（姓名、关系标签、别名列表 `aliases`、关联系统注册用户 `linked_user_id`、备注）。
   - 支持**别名合并**（如将「宝贝」「小美」合并入「女友」，自动融合 `aliases` 并将原有关联事项全部无损迁移至目标人物）。
   - 事项与人物关联支持 4 种角色：`waiting_for`（我在等对方）、`promised_to`（我欠对方的承诺）、`participant`（共同参与）、`assignee`（负责人）。
2. **视图六：人物 / 跟进视角（`web/src/views/people/`）**：
   - 左侧人物列表（搜索、关系徽章、别名展示、待跟进红/紫角标、新建与合并入口）。
   - 右侧 4 大结构化聚合区：
     1. **我在等对方的事项**（支持「一键标记已回复」直接关闭跟进，以及「发起催办提醒」快速创建 `followup_nudge` 提醒）；
     2. **我欠对方的承诺**；
     3. **共同推进的事项**（涵盖 `item_people` 关联及关联系统用户的共同项目排期）；
     4. **相关历史备忘**（支持「一键转为待办任务」）。
3. **AI 捕获管道人物上下文注入与自动沉淀**：
   - 发往 LLM 的最小上下文注入当前用户的高频人物名与别名（严格仅本人数据），AI 拆解时自动归一化别名；确认入库时若包含 `waiting_for` 或 `ai_meta.people`，自动匹配已有（或新建）人物并写入 `item_people`。

---

## 2. 安全边界与边界条件

1. **严格个人隐私隔离（铁律）**：
   - `people` 完全归属 `owner_id`，Bob 绝不可查询、修改、合并或删除 Alice 的人物档案，即使两人同处一个共同项目。
   - `GET /api/v1/items/{itemId}` 返回的 `people` 列表仅包含 `p.owner_id == current_user_id` 的人物关联，杜绝暴露他人的私人备注与亲密别名。
2. **合并事务原子性与去重**：
   - 不能将人物合并到自身（返回 `400`）；合并后源人物的 `name` 与 `aliases` 去重并入目标 `aliases`（排除目标 `name`），`item_people` 冲突安全跳过（`ON CONFLICT DO NOTHING`）。

---

## 3. 测试用例清单

- **纯函数与真实 PostgreSQL 集成测试（`server/internal/httpx/s7_people_integration_test.go`）**：
  - 人物 CRUD、空间隔离（Bob 访问/合并/删除 Alice 人物一律 `404`；共同项目事项上 Alice 标注私人人物别名，Bob 查详情 `people` 为空）。
  - 别名合并原子迁移验证（合并后旧人物删除、别名融合去重、原有关联事项完整归入目标人物的 4 大聚合分区）。
  - AI 文本捕获确认入库自动匹配别名沉淀人物并关联 `item_people`。
- **测试环境浏览器端到端验收（Playwright）**：使用真实模型（聚合网关）触发 AI 拆解自动沉淀人物、测试别名合并、「一键标记已回复」、「发起催办提醒」、「备忘一键转任务」，输出 `docs/features/s7-people-followup.md`。
