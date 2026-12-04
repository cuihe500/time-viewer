# Micro-Spec: S8 — 多模态截图识图（VLM）与自然语言智能改查（UPDATE / QUERY）

> **切片编号**：Slice 8（Phase 2 AI 全能多模态入口收官）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00008_multimodal_and_nl_ai.sql`；接口与字段契约见 `docs/openapi.yaml`。

---

## 1. 目标与范围

1. **独立可插拔多模态视觉模型（VLM）与截图识图录入**：
   - `ai_provider_configs` 扩展支持 `vlm` 能力（可独立配置视觉多模态模型如 `Qwen3-VL`，未配置时平滑回退至 `llm`）。
   - `POST /api/v1/captures/image` 支持上传聊天截图、车票/酒店订单、活动海报或手写便签（PNG/JPEG/WebP ≤ 15MB，前端支持点击上传、拖拽与 `⌘V/Ctrl+V` 剪贴板直接粘贴），经 OpenAI 兼容多模态 `image_url` 接口拆解为标准结构化预览卡片，经用户确认后原子入库。
   - 原图安全落盘 `STORAGE_DIR/captures/<user_id>/`，`GET /api/v1/captures/{captureId}/image` 严格仅创建者本人可访问；L3 详情抽屉溯源区仅对本人展示原图预览。
2. **自然语言修改（UPDATE 补丁确认闭环）**：
   - `POST /api/v1/captures/update`：输入如「把明天和老王的会推迟到周五下午两点」「把订高铁票标为已完成」；后端先按当前用户权限召回候选事项，LLM 输出结构化修改补丁（`item_id` + `changes` + `reason`），后端强校验权限与字段合法性并生成前后 Diff 预览（`status = 'preview'`，**严禁静默覆盖**），用户勾选确认后经 `POST /api/v1/captures/{captureId}/confirm-update` 应用修改。
3. **自然语言日程问答查询（QUERY）**：
   - `POST /api/v1/ai/query`：输入如「这周我和顾明有哪些共同安排？」「目前还有哪些事在等别人回复？」；LLM 将问题解析为安全的只读结构化筛选参数（绝不生成或执行原始 SQL），后端在当前用户可见事项范围内查询 PostgreSQL 后由 LLM 整理暖心回答，并返回可点击直达 L3 详情抽屉的事项卡片列表。

---

## 2. 安全边界与防御性兜底（严格 TDD）

1. **越权 `item_id` 拦截**：若 LLM 在 `UPDATE` 补丁中幻觉输出不属于当前用户可见范围的 `item_id`，后端 sanitizer 必须丢弃该补丁，且 `confirm-update` 事务内再次逐条校验成员资格。
2. **无原始 SQL 注入风险**：`QUERY` 管道仅接受白名单结构化筛选 JSON，由后端 Go 代码调用强类型 `item.Service.List` 与安全日期过滤执行，彻底杜绝越权与注入。
3. **图片附件隐私隔离与防穿越**：`GET /captures/{id}/image` 校验 `user_id` 归属与 `STORAGE_DIR/captures` 根目录前缀，跨用户访问一律 `404`。

---

## 3. 测试用例清单

- **后端严格 TDD 单元测试（`server/internal/ai/nl_test.go`）**：
  - `SanitizeUpdatePatches`：合法补丁 Diff 生成、越权/不存在 `item_id` 静默剔除、非法 `status`/`priority` 忽略、`start_at > due_at` 防护。
  - `FilterItemsForNLQuery`：按空间、项目名、人物名、等待跟进、日期窗口、关键词过滤。
  - VLM 多模态 `image_url` 请求体构造单测。
- **后端真实 PostgreSQL 集成测试（`server/internal/httpx/s8_multimodal_nl_integration_test.go`）**：
  - VLM 配置与脱敏、图片上传识图预览与确认、跨用户访问原图返回 `404`、自然语言 UPDATE 预览 + 越权 ID 拦截 + 确认落盘（重复确认 `409`）、自然语言 QUERY 只读检索严格不泄露他人私人事项。
- **测试环境真实模型 + Playwright 浏览器实测**：使用聚合网关真实 VLM（`Qwen/Qwen3-VL-30B-A3B-Instruct`）识别一张动态生成的模拟聊天/车票截图，使用真实 LLM（`Pro/deepseek-ai/DeepSeek-V3.2`）执行自然语言 UPDATE（确认 Diff 补丁生效）与自然语言 QUERY（展示回答与可点击事项卡片），产出 `docs/features/s8-multimodal-nl-ai.md`。
