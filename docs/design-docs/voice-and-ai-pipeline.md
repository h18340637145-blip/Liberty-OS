# 语音/文本快记、智能归类与受门控 AI 复盘管线设计

> 关联源码：[apps/api/src/services/voice-transcription.ts](../../apps/api/src/services/voice-transcription.ts)、[apps/api/src/services/ai-classifier.ts](../../apps/api/src/services/ai-classifier.ts)、[apps/api/src/services/voice-storage.ts](../../apps/api/src/services/voice-storage.ts)、[packages/shared/src/calculators/memo-parse.ts](../../packages/shared/src/calculators/memo-parse.ts)、[packages/shared/src/calculators/ai-gate.ts](../../packages/shared/src/calculators/ai-gate.ts)、[apps/miniprogram/miniprogram/components/text-quick-card/index.ts](../../apps/miniprogram/miniprogram/components/text-quick-card/index.ts)。

## 1. 端到端语音/文本快记与双通道降级流水线

```mermaid
sequenceDiagram
    participant MP as 小程序 voice-drawer / text-quick-card
    participant API as Hono API (/api/v1)
    participant STORE as 私有语音桶 + storage_objects
    participant ASR as 智谱 glm-asr-2512 / 腾讯云备用
    participant LLM as 智谱 glm-4-flash / 确定性规则引擎

    alt 语音入口：长按录音 MP3 (16kHz 单声道, 350ms~30s, <=3MB)
        MP->>API: POST /voice/upload -> POST /voice/parse (失败降级 /ai/voice-transcribe)
        API->>STORE: 写入对象并登记 24h 过期台账 + 1h 签名引用
        API->>ASR: 主选智谱 ASR (M4A/AAC 自动 ffmpeg 转 WAV)，失败切腾讯云 16k_zh
        API->>LLM: sanitizeTextForAi 脱敏 -> 10 模块 JSON 拆卡 (超时回退本地规则引擎)
        API-->>MP: 返回转写原文 + 待确认草稿卡
    else 文本快记：全站 10 模块粘贴备忘录或单句 (<=2000字)
        MP->>API: POST /ai/voice-parse (transcript + entryModule + today)
        API->>LLM: sanitizeTextForAi 脱敏 -> 智谱 JSON 拆卡 (max_tokens=2048, <=30张) / 多行规则兜底
        API-->>MP: 返回对应领域待确认草稿卡
    end
    MP->>API: 用户核对/修改后确认 (ai_voice_* / ai_text_* 幂等入账、更新档案或预填本页表单)
```

## 2. 确定性中文金额与分类规则兜底设计

为防止大模型幻觉把物品数量当成金额，或在外部 API 超时时导致语音不可用，`ai-classifier.ts` 内置了强确定性防线：
1. **量词与金额词法分离 + 跨天备忘多行切分**：精确识别带货币单位（`块`/`元`/`毛`/`角`/`分`）的阿拉伯数字与中文数词（如“两块钱”→ `200` 分、“五块钱”→ `500` 分、“三十八块五”→ `3850` 分、“八千元”→ `800000` 分），忽略跟在`根`/`个`/`杯`/`次`/`件`前的纯数量词（确保“今天买了一根油条花了两块钱”解析为 `¥2.00`、“今天花 5 块钱买了两根油条”解析为 `¥5.00`）；同时 `memo-parse.ts` 支持解析独立日期段标题（`12月1日`、`11.29`、`昨天`）与列表序号，对全站 10 个模块执行越界数值夹紧与非账务只读沙盒草稿隔离。
2. **后台可配三类归类规则（`public.ai_classification_rules`）**：
   - `conflict`（冲突纠偏）：如手选“医疗”但文本含“父母百万医疗险”，提示改归「保险 → 长辈」（走保障桶全年滚存考核，避免误占月度医疗门诊额度，`C-07`）；
   - `clear`（明确直归）：如“云服务器”“GPT Plus”直接归入「个人创业 → SaaS 与工具」；
   - `ambiguous`（歧义提醒）：如“买书/学习资料”，提示用户确认为「个人提升 → 学习工具」或「生活与娱乐 → 数字内容」。

## 3. Liberty AI 月度复盘防幻觉与隐私硬门控

月度复盘调用高阶推理模型 `glm-4-plus`（配置于 `ai_runtime_configs.pro_model`），后端在构造 Prompt 前执行三道不可绕过的硬校验：

1. **7 个实记自然日硬门控（`evaluateAiReviewGate`）**：
   - 对用户本次勾选的每个授权维度（`finance`、`family`、`career`、`health`），按自然日去重统计当月**本人手记或主动确认**的有效记录日期数（未确认作息模板预填、纯预算估算、自动校准差额均计 `0` 天）。
   - 凡实记自然日 `< system_params.ai_min_recorded_days`（默认 `7`）的维度，后端直接在代码中拦截该维度的趋势推断请求，强制写入 `记录不足（本月仅记录 X 天，需满 7 天方可进行趋势判断）` 并列入 `informationGaps`。
2. **伴侣数据隔离墙**：
   - 仅当存在活跃家庭且伴侣记录 `family_members.share_summary_to_ai === true` 时，才允许读取已获授权的家庭汇总指标与共同账单；任何条件下均不查询伴侣的私人流水表行。
3. **预算快照冻结与多版本追溯（`public.ai_monthly_reviews`）**：
   - 每次生成复盘时，将当时的预算配比与已用额完整序列化存入 `budget_snapshot`，递增 `version_no`（`UNIQUE (user_id, review_month, version_no)`）。
   - 用户事后修改历史月预算不会静默篡改旧报告；唯有主动点击「重新生成复盘」才会生成携带新时间戳的新版本记录。
