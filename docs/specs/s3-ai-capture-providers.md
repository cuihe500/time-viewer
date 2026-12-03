# Micro-Spec: S3 — AI 文本/语音捕获拆解预览闭环、可插拔 Provider 配置与原始溯源

> **切片编号**：Slice 3（Phase 1 MVP 核心 AI 闭环）  
> **状态**：已实现（Implemented）  
> **单一事实来源**：表结构见 `server/internal/db/migrations/00004_ai_captures_and_providers.sql`；接口与字段契约见 `docs/openapi.yaml`（本文档仅约束范围、状态流转、安全边界、边界条件与测试标准，不重复抄写字段定义）。

---

## 1. 目标与范围

1. **可插拔 AI Provider 抽象与安全配置**：
   - 在 `server/internal/ai/` 建立统一 `LLMProvider`（OpenAI `/v1/chat/completions` 兼容协议，支持 Gemini / OpenAI / DeepSeek / Qwen / Ollama 等）与 `STTProvider`（OpenAI `/v1/audio/transcriptions` 兼容协议，支持 Whisper / Groq / Faster-Whisper 等）接口。
   - 用户可在前端设置弹窗中独立配置 `llm` 与 `stt` 通道，API Key 经基于 `APP_SECRET` 派生的 **AES-256-GCM** 加密落库，所有接口返回一律脱敏；支持「测试连接」。
   - 支持可选的环境变量服务端默认配置兜底（`AI_LLM_*` / `AI_STT_*`），个人自建与伴侣共用零门槛，且个人配置优先覆盖。
2. **多模态（文本 + 语音）捕获与结构化拆解预览闭环**：
   - 全局常驻 AI 快捷入口（顶栏捕获条 / `⌘K` / 手机端底部悬浮按钮），支持粘贴长文本/聊天记录，或通过 Web Audio `MediaRecorder` 录音 / 上传音频转写后拆解。
   - 原始文本、语音转写文本与本地音频附件（存 `STORAGE_DIR/captures/<user_id>/`）全部落入 `captures` 表，默认生成 `status = 'preview'` 的结构化拆解预览，**绝不静默落盘事项**。
   - 前端弹出**结构化预览卡片**，支持勾选/取消单条事项、行内微调标题/类型/归属项目/模糊或精确时间/优先级/子任务/等待对象，醒目标注「建议归入共同项目」或「已降级回个人空间」，用户一键「确认入库」后原子事务写入 `items` 并关联 `capture_id`。
3. **L3 详情抽屉原始溯源（严格隐私隔离）**：
   - 由 AI 拆解生成的事项在 L3 详情抽屉展示可折叠的「原始录入溯源」区（原文 / 转写文本 / 语音回放）。
4. **Prompt 资产化与黄金样本评测（EDD）**：
   - System Prompt 与输出 JSON Schema 沉淀于 `server/internal/ai/prompts/`（`go:embed` 加载）。
   - 黄金评测样本集与自动化评估框架沉淀于 `server/internal/ai/evals/`，首批内置 10 条覆盖单条/多条拆解、模糊时间、等待跟进、共同项目路由、私密信息隔离、聊天记录多发言人的真实日常样本。

> 注：截图多模态识图与自然语言修改/查询（`UPDATE` / `QUERY`）归属 Phase 2；本切片在 Schema 与 Prompt 中预留 `intent` 字段确保平滑扩展。

---

## 2. 数据表与 API 契约变更清单

### 2.1 数据库迁移（`00004_ai_captures_and_providers.sql`）
- 新增 `ai_provider_configs` 表：
  - 按 `(user_id, capability)` 唯一约束（`capability IN ('llm', 'stt')`）。
  - 存储 `provider_type`、`base_url`、`model`、`api_key_encrypted`、`language`（STT 可选）、`enabled`、`created_at`、`updated_at`。
- 新增 `captures` 表：
  - 归属 `user_id`（`ON DELETE CASCADE`），记录 `input_type`（`text` / `voice`）、`raw_text`、`transcript_text`、`audio_path`、`audio_mime`、`ai_preview_json`（JSONB）、`status`（`preview` / `confirmed` / `discarded` / `failed`）、`error_message`、`model_used`、`created_at`、`confirmed_at`。
- 为 `items.capture_id` 补充外键约束 `REFERENCES captures(id) ON DELETE SET NULL` 与索引 `idx_items_capture_id`。

### 2.2 OpenAPI 契约增量（`docs/openapi.yaml`）
- **AI Provider 配置（需登录）**：
  - `GET /api/v1/ai/providers`：获取当前用户的 `llm` / `stt` 配置状态（脱敏 `api_key_masked`，标识是否已配置及来源 `user` / `server_default` / `none`）。
  - `PUT /api/v1/ai/providers/{capability}`：创建/更新指定能力（`llm` 或 `stt`）配置；`api_key` 留空则保留原密钥，`clear_api_key: true` 则清空。
  - `POST /api/v1/ai/providers/{capability}/test`：校验当前已保存（或临时传入）配置的连通性，返回延迟与结果摘要。
- **AI 捕获与确认闭环（需登录）**：
  - `POST /api/v1/captures/text`：提交文本/聊天记录 -> 注入当前用户上下文 -> 调 LLM 拆解 -> 后端防御性校验与空间兜底 -> 返回 `Capture`（含 `preview`）。
  - `POST /api/v1/captures/voice`：`multipart/form-data` 上传音频（限制 20MB，白名单 `audio/*` / `video/webm`）-> 落盘 -> 调 STT 转写（若传 `transcript_override` 或 STT 失败支持编辑重试）-> 调 LLM 拆解 -> 返回 `Capture`。
  - `GET /api/v1/captures`：获取当前用户近期捕获历史（仅本人）。
  - `GET /api/v1/captures/{captureId}`：获取单条捕获详情与预览结果（仅本人）。
  - `GET /api/v1/captures/{captureId}/audio`：流式返回原始语音附件以供回放（仅本人，防路径穿越）。
  - `POST /api/v1/captures/{captureId}/confirm`：用户确认（并可提交微调后的）拆解条目列表 -> 事务校验权限并批量创建 `items` 与 1 级子任务 -> 标记 `status = 'confirmed'` 并返回创建的事项列表。
  - `POST /api/v1/captures/{captureId}/discard`：放弃预览，标记 `status = 'discarded'`。
- **既有接口增强**：
  - `GET /api/v1/items/{itemId}` 响应新增可空字段 `source_capture`（仅当 `capture.user_id == current_user_id` 时返回原文/转写/音频标记，避免混合录入泄露他人私密上下文）。

---

## 3. 状态流转与关键边界条件（Edge Cases）

1. **严格隐私与空间隔离（铁律）**：
   - `ai_provider_configs` 与 `captures` 全部按 `user_id` 强隔离；非创建者访问 `GET /captures/{id}`、`/audio`、`/confirm`、`/discard` 一律返回 `404 NOT_FOUND`。
   - **混合录入溯源防泄露**：若 Alice 一次语音同时拆出 1 条私密任务与 1 条共同项目任务，共同项目成员 Bob 查看该事项详情时，`source_capture` 返回 `null`（绝不向 Bob 暴露 Alice 含私密内容的完整语音/原文）。
   - **最小上下文注入**：发往 LLM 的上下文仅包含当前时间+时区、当前用户有成员资格的项目清单（ID、名称、是否共享、协作成员昵称），绝不注入其他用户私人数据。
2. **AI 幻觉与脏输出防御兜底（严格 TDD）**：
   - 支持从 Markdown 代码块（`` ```json ... ``` ``）或带前后缀说明文字中提取合法 JSON；无法解析或缺失全部有效条目时，记录 `captures.status = 'failed'` 并返回明确可读错误（`AI_PARSE_FAILED`）。
   - **非法/越权 `suggested_project_id` 降级**：若模型输出的 `suggested_project_id` 不在当前用户可见项目集合中，或为空，或 `visibility_hint == 'private'` 但指向共享项目，后端自动强制降级为当前用户的**默认个人项目**（`is_default = true`），并标注 `project_downgraded = true`。
   - **枚举与字段归一化**：非法 `type` 降级为 `task`；非法 `priority` 钳制在 `0..3`；非法 `time_precision` 按时间字段自动推断；`start_at > due_at` 时自动清空 `start_at` 或保留单点 `due_at` 避免落盘失败；空白标题条目丢弃；单次拆解上限 20 条，每条子任务上限 20 个。
   - **模糊时间保留原则**：当模型标注 `time_precision = 'fuzzy'` 时，必须保留 `fuzzy_time_label`，且默认不强行填入硬截止 `due_at`（若模型给出参考建议时间，仅存 `ai_meta.suggested_due_at`，主状态落为 `unscheduled` 进入待排期池）。
3. **确认入库状态机**：
   - 仅 `status = 'preview'` 允许 `confirm` 或 `discard`；对已 `confirmed` 的 capture 重复调用 `confirm` 返回 `409 CONFLICT`（防重复入库）；对已 `discarded` 或 `failed` 调用 `confirm` 返回 `400 INVALID_REQUEST`。
   - `confirm` 请求体必须至少包含 1 条待入库事项；每条事项的 `project_id`、`assignee_id` 在事务内复用 `item` 领域规则强校验，任一条越权或非法则整批回滚。
4. **加密、脱敏与本地附件安全**：
   - AES-256-GCM 加密密钥从 `APP_SECRET` 经 SHA-256 域分离派生（开发环境若未设 `APP_SECRET` 使用进程级提示 + 开发固定派生密钥，生产环境 `config.Validate()` 已强制 ≥ 32 字节）。
   - 语音附件大小上限 20MB，文件名由服务端 `capture_id` + 白名单后缀生成，彻底杜绝路径穿越；读取音频时验证文件位于 `STORAGE_DIR/captures` 根目录内。
5. **无 AI 配置时的降级体验**：
   - 用户未配置 LLM 时触发拆解返回 `422 AI_NOT_CONFIGURED`，前端友好引导点击「去配置 AI 模型」直达设置弹窗；常规手动极速录入（S2）继续完全可用不受影响。

---

## 4. 测试用例清单与验收标准

### 4.1 后端严格 TDD 单元测试
1. **AES-GCM 加解密与脱敏（`internal/ai/crypto_test.go`）**：
   - 往返加解密正确、随机 Nonce（同明文每次密文不同）、篡改密文/换密钥解密失败、空明文处理、不同长度 API Key 脱敏格式正确。
2. **AI Schema 校验与防御性兜底（`internal/ai/sanitizer_test.go`）**：
   - 表驱动覆盖：干净 JSON、带 Markdown 围栏脏 JSON、完全损坏 JSON、缺 `items`/空标题、非法 `type`/`priority`/`time_precision`、`start_at > due_at` 修正、模糊时间保留（不编造 `due_at` 且落 `unscheduled`）、越权/不存在 `suggested_project_id` 降级回默认个人空间并设 `project_downgraded=true`、`assignee_hint` 匹配本人与共同项目成员、无效 `assignee_hint` 安全置空。
3. **Provider HTTP 协议适配器（`internal/ai/provider_test.go`）**：
   - 基于 `httptest.Server` 验证 OpenAI 兼容 LLM 请求体构造（含 `response_format` 降级兼容）、超时与错误码映射；验证 Whisper Multipart 上传解析与错误处理。
4. **黄金样本评测框架（`internal/ai/evals/eval_test.go`）**：
   - 内置 10 条真实中文日常口语/聊天记录黄金样本（`golden_dataset.json`），默认 `go test ./...` 执行确定性离线管道回归（Prompt 渲染 + 样本期望校验 + Sanitizer 指标）；通过环境变量开关支持连接真实 LLM 跑量化评分（JSON 合规率 / 模糊时间保留率 / 空间隔离准确率）。

### 4.2 后端真实 PostgreSQL 集成测试（`s3_ai_integration_test.go`，严格 TDD）
1. **Provider 配置 CRUD 与脱敏隔离**：
   - Alice 保存 LLM/STT 配置 -> `GET` 返回脱敏 Key 且不含明文；再次更新其他字段不传 `api_key` 时原密文保留；`clear_api_key: true` 成功清空；Bob 看不到 Alice 的配置。
2. **文本与语音捕获完整闭环（注入 Fake STT/LLM Provider）**：
   - Alice 提交文本 -> 生成 `preview` -> 模拟模型返回越权项目 ID（Bob 的私人项目）时预览中自动降级为 Alice 默认个人空间 -> 修改预览项后 `confirm` -> 事务批量创建事项与子任务并关联 `capture_id`，再次 `confirm` 返回 `409`。
   - Alice 上传语音 -> 附件落盘 -> STT 转写 + LLM 拆解 -> `GET /captures/{id}/audio` 正常返回音频流。
3. **捕获与溯源空间隔离矩阵**：
   - Bob 尝试 `GET` / `audio` / `confirm` / `discard` Alice 的 capture 一律返回 `404`。
   - Alice 确认入库 1 条共同项目事项（含 `capture_id`）：Alice 查详情时包含 `source_capture`，同项目成员 Bob 查该事项详情时可见事项本身但 `source_capture == null`。
   - `confirm` 请求体中若篡改某条 `project_id` 为非成员项目，整批回滚并返回 `404`。

### 4.3 前端纯函数单测与自动化门禁
- 前端纯函数单测（Vitest）：预览草稿编辑/勾选状态归一化与 `confirm` 请求体构造、Provider 表单状态校验。
- 全量门禁：`make sqlc-gen && make api-gen && make check` 全部通过（零 `any`、零 `go vet` 警告、全部单测与集成测试绿灯）。
