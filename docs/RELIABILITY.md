# RELIABILITY.md — 可靠性、事务一致性与降级容错标准

> 本文定义 LIBERTY OS 在资金账务准确性、跨驱动事务原子性、幂等防重、外部 AI/语音故障降级以及后台对账自愈方面的工程标准。

## 1. 账务与治理事务原子性标准

1. **三驱动统一 `db.transaction` 契约（[client.ts](../apps/api/src/db/client.ts)）**：
   - `postgres_tcp` 与 `pglite`：使用原生 `BEGIN` / `COMMIT` / 异常自动 `ROLLBACK`（PGlite 额外通过串行 `txChain` 互斥锁防止单连接并发事务交错）。
   - `cloudbase_gateway`：无状态 HTTP 网关无法跨请求保持事务游标，因此在 `db.transaction` 回调内将所有参数化 SQL 插值收集为队列，提交时一次性调用数据库端 PL/pgSQL 存储过程 `public.liberty_backend_batch_exec(statements jsonb)`，确保单次 PostgreSQL 事务全成或全败。
2. **强制开启事务的场景清单**：
   - 记账写入 + 月度预算桶 `cached_spent_cents` 同步 + 月底补录余款冲减；
   - 原付款删除 + 月度预算缓存回退 + 补录余款恢复；
   - 工作垫付报销回款流水 + 原垫付单 `reimbursed_cents` / `converted_expense_cents` 状态迁移；
   - 家庭内部转账确认、共同改删账审批执行、成员退出触发未决单作废与空间归档；
   - 配置版本发布与完整快照回滚（`budget_bucket_dicts` + `category_dicts` + `system_params` + `config_versions` + `admin_audit_logs`）；
   - 一切 Web 后台高危变更与其对应的 `admin_audit_logs` 留痕写入。

## 2. 全链路幂等与防重设计

| 业务入口 | 幂等键 / 唯一约束机制 | 重复提交时的确定性行为 |
| --- | --- | --- |
| 微信首次并发登录建账 | `master_users(wechat_openid)` UNIQUE + `uniq_ledgers_personal_default` 部分唯一索引 | `ON CONFLICT` 幂等返回同一主账号与唯一默认个人账本，绝不产生双默认账本 |
| 手动记账 / 语音与文本快记草稿确认入账 | `transactions.idempotency_key` UNIQUE（含 `ai_voice_*` / `ai_text_*`） | 弱网重试或连点确认仅首次入账，重复请求返回已有记录或幂等拦截，绝不双倍扣余额 |
| 离线微信/支付宝账单导入 | `uniq_transactions_import_ext` `(ledger_id, import_source, external_tx_id)` 部分唯一索引 | 自动标为 `duplicate` 并跳过重复外部单号；相同日期+金额+方向标记相似候选 |
| 原付款全额退款删除 | `idx_transactions_linked_tx_id` 历史退款关联检查 + 行存在性检查 | 若已关联历史 `tx_kind='refund'` 记录则硬阻断（`HISTORICAL_REFUND_ALREADY_APPLIED`）；删除失败保留原统计，重复删除不二次调账 |
| 家庭内部转账与改删审批 | `family_internal_transfers.idempotency_key` UNIQUE + `uniq_family_pending_change_target` 部分唯一索引 | 同一共同账单或转账同时最多允许 1 条 `pending` 申请；仅 `pending_confirm` 状态的转账允许伴侣确认一次 |
| 月度目标日历打勾 | `goal_daily_marks` `UNIQUE (goal_id, mark_date)` | `UPSERT` 保留同目标同日最后一次成功保存状态，清除标记走幂等 `DELETE` |
| 三期主动预警通知 | `user_notifications.dedupe_key` UNIQUE | 同一业务周期同一预警事件仅落库一条通知 |

## 3. 语音与 AI 服务多级降级链路

外部语音识别与大模型属于天然不可靠依赖，系统必须保证**任何外部 AI 故障均不阻塞用户完成记账与规划**：

1. **上传与转写双通道容灾（[voice-transcription.ts](../apps/api/src/services/voice-transcription.ts)）**：
   - 主路径：小程序上传 MP3 至私有 `voice` 桶 → 调 `/api/v1/voice/parse` 单次请求返回转写文本 + 结构化草稿卡。
   - 对象存储故障降级：若 `/voice/upload` 失败但小程序处于有效登录态，前端自动切换直传音频至 `/api/v1/ai/voice-transcribe` 先展示文字，再调 `/api/v1/ai/voice-parse` 拆卡。
   - 主备 ASR 自动切换：优先调用智谱 `glm-asr-2512`（超时下限 `20s`，AAC/M4A 自动经容器内置 `ffmpeg` 转码为 `16kHz` WAV）；失败或未配置时自动切换腾讯云一句话识别 `16k_zh`（超时下限 `10s`）。
2. **分类与全模块拆卡确定性回退（[ai-classifier.ts](../apps/api/src/services/ai-classifier.ts)）**：
   - 默认调用智谱快模型 `glm-4-flash`（超时默认 `6000ms`，多卡拆卡下限 `10000ms`、`max_tokens: 2048`）。
   - 当模型超时、返回非法 JSON、触发单用户日配额上限、或后台开启 `emergency_fallback = true` 紧急降级开关时，自动回退至 `@liberty/shared` 多行备忘切分器 + 服务端确定性中文数词金额解析器 + `ai_classification_rules` 规则引擎（确保“今天买了一根油条花了两块钱 → 餐饮 ¥2.00”“三十八块五午饭 + 八千工资 → 双卡拆分”及非账务只读沙盒模块草稿在零外部大模型条件下依然 100% 可用），并在 `ai_usage_logs` 记录 `status='timeout_degraded'` 与原因。
3. **客户端输入不丢失承诺**：
   - 无论转写还是文本拆卡在哪一步失败，语音抽屉（`voice-drawer`）与内联文本快记组件（`text-quick-card`）均完整保留已获取或粘贴的原文供用户编辑重试，绝不清空用户输入内容。

## 4. 账务一致性核对与受控自愈（`/api/admin/v1/reconcile/*`）

- **只读一致性巡检（`readonly_check`）**：对指定账本核查 6 类不变量（账户基准时点合法性、月底补录余款非负性、工作垫付已报销+转消费不超过本金、原付款与历史退款无双重冲减、`monthly_budgets.cached_spent_cents` 缓存与真实有效流水+垫付转消费净额偏差、幂等约束完整性），只记录 `reconciliation_runs` 诊断快照，不改业务数据。
- **受控缓存重算（`controlled_recalc`）**：仅在填写明确 `reason` 后重建派生缓存列 `monthly_budgets.cached_spent_cents`，**严禁后台重算程序篡改用户原始 `transactions` 或已确认 `account_calibrations` 基准**。

## 5. 临时对象生命周期治理（`public.storage_objects`）

- 所有语音临时文件与离线账单导入临时对象写入时均登记 `storage_objects`（默认 `expires_at = now() + 24h`）。
- 签名下载链接有效期严格限制为 `1 小时`。
- 后台 `/api/admin/v1/jobs/cleanup-temp` 与导入任务清理入口执行远端存储物理 `DELETE`，成功后同事务标记 `status='cleaned'`，失败记录 `status='delete_failed'` 与 `last_error` 供补偿重试。
