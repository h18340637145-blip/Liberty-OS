-- ============================================================================
-- LIBERTY OS Stage 1 Incremental Migration
-- Migration: 20261201000200_prd_ten_categories_and_supplement_mode
-- 1. Adds supplement_mode ('full' | 'diff') to monthly_lump_sums
-- 2. Streamlines category_dicts to the 10 standard expense categories (removes 'cat' & pet insurance sub-item)
-- 3. Aligns AI classification rules & ASR hotwords with the 10-category PRD
-- ============================================================================

ALTER TABLE public.monthly_lump_sums
  ADD COLUMN IF NOT EXISTS supplement_mode varchar(16) NOT NULL DEFAULT 'full'
  CHECK (supplement_mode IN ('full', 'diff'));

DELETE FROM public.category_dicts WHERE code = 'cat';

UPDATE public.category_dicts
SET
  sub_categories = '["本人","长辈"]'::jsonb,
  examples = '个人保费、父母长辈保费',
  updated_at = now()
WHERE code = 'insurance';

UPDATE public.category_dicts
SET sort_order = CASE code
  WHEN 'housing' THEN 1
  WHEN 'dining' THEN 2
  WHEN 'transport' THEN 3
  WHEN 'lifestyle' THEN 4
  WHEN 'travel' THEN 5
  WHEN 'homecoming' THEN 6
  WHEN 'insurance' THEN 7
  WHEN 'medical' THEN 8
  WHEN 'startup' THEN 9
  WHEN 'learning' THEN 10
  ELSE sort_order
END;

INSERT INTO public.ai_classification_rules (
  id, rule_kind, keywords, target_category_code, target_sub_category, reason, enabled, updated_at
) VALUES
  (
    'RULE-01',
    'conflict',
    '["父母医疗险","父母百万医疗险","长辈保费","百万医疗险","重疾险","意外险"]'::jsonb,
    'insurance',
    '长辈',
    '描述含商业保费属性，提醒改选「保险 → 长辈/本人」（归入保障与防风险全年滚存考核，勿计入普通医疗门诊）',
    true,
    now()
  ),
  (
    'RULE-02',
    'clear',
    '["云服务器","域名续费","GPT Plus","SaaS"]'::jsonb,
    'startup',
    'SaaS 与工具',
    '消费对象明确为个人创业与开发基础设施，归入「个人创业 → SaaS 与工具」',
    true,
    now()
  ),
  (
    'RULE-03',
    'ambiguous',
    '["买书","买资料","学习资料","技术专栏"]'::jsonb,
    'learning',
    '学习工具',
    '请核对分类：请确认是技能进阶资料（个人提升 → 学习工具）还是休闲数字内容（生活与娱乐 → 数字内容）',
    true,
    now()
  )
ON CONFLICT (id) DO UPDATE SET
  rule_kind = EXCLUDED.rule_kind,
  keywords = EXCLUDED.keywords,
  target_category_code = EXCLUDED.target_category_code,
  target_sub_category = EXCLUDED.target_sub_category,
  reason = EXCLUDED.reason,
  enabled = EXCLUDED.enabled,
  updated_at = now();

DELETE FROM public.asr_hotwords WHERE word IN ('驱虫药', '猫砂');

INSERT INTO public.asr_hotwords (word, enabled)
VALUES ('医保个账', true)
ON CONFLICT (word) DO UPDATE SET enabled = true;
