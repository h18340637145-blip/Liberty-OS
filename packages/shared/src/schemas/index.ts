import { z } from 'zod';

export const YearMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, '格式须为 YYYY-MM');
export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '格式须为 YYYY-MM-DD');

export const BudgetBucketCodeSchema = z.enum([
  'essential',
  'flexible',
  'protection',
  'growth',
  'savings',
]);

export const MiniProgramLoginRequestSchema = z.object({
  code: z.string().min(1).optional(),
  devOpenid: z.string().min(3).max(64).optional(),
});

export const ProfileUpdateSchema = z.object({
  displayName: z.string().trim().max(40).optional(),
  gender: z.enum(['male', 'female', 'other', 'unspecified']).optional(),
  birthday: IsoDateSchema.nullable().optional(),
  workStatus: z.string().trim().max(40).optional(),
  roleTitle: z.string().trim().max(80).optional(),
  netSalaryCents: z.number().int().min(0).optional(),
  salaryEffectiveMonth: YearMonthSchema.optional(),
  confirmedNecessaryCostCents: z.number().int().min(0).nullable().optional(),
  catSceneEnabled: z.boolean().optional(),
});

export const BucketRatioItemSchema = z.object({
  code: BudgetBucketCodeSchema,
  ratioBp: z.number().int().min(0).max(10_000),
});

export const SaveAnnualBudgetSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  buckets: z.array(BucketRatioItemSchema).length(5),
});

export const ApplyAnnualBudgetSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  currentMonth: YearMonthSchema,
  overwriteHistory: z.boolean().default(false),
  confirmedOverwrite: z.boolean().default(false),
});

export const SaveMonthlyBudgetSchema = z.object({
  yearMonth: YearMonthSchema,
  buckets: z.array(BucketRatioItemSchema).length(5),
  gameSubBudgetCents: z.number().int().min(0).nullable().optional(),
});

export const CreateAccountSchema = z.object({
  name: z.string().trim().min(1).max(50),
  accountType: z.enum(['debit_card', 'cash']),
  initialBalanceCents: z.number().int().nullable().optional(),
  includeInSavings: z.boolean().default(true),
  includeInRunway: z.boolean().default(true),
});

export const CalibrateAccountSchema = z.object({
  actualBalanceCents: z.number().int(),
  calibratedAt: z.string().optional(),
  includeDiffInUncategorized: z.boolean().default(false),
  confirmedWithLumpSum: z.boolean().default(false),
  note: z.string().trim().max(120).optional(),
});

export const CreateTransactionSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(120),
  direction: z.enum(['income', 'expense', 'self_transfer']),
  amountCents: z.number().int().positive(),
  categoryCode: z.string().trim().min(1).max(40),
  subCategoryName: z.string().trim().min(1).max(40),
  occurredOn: IsoDateSchema,
  budgetMonth: YearMonthSchema.optional(),
  bonusPeriod: z.string().trim().max(16).nullable().optional(), // e.g. '2026-Q1' or '2026'
  accountId: z.string().min(1),
  counterpartyAccountId: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(240).optional(),
  source: z.enum(['manual', 'voice', 'import']).default('manual'),
  deductFromLumpSum: z.boolean().default(false),
  tags: z.array(z.string().max(32)).max(10).default([]),
  beneficiary: z.string().trim().max(32).nullable().optional(),
  subscription: z
    .object({
      cycle: z.enum(['monthly', 'quarterly', 'yearly']),
      nextRenewalDate: IsoDateSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
});

export const SupplementModeSchema = z.enum(['full', 'diff']);
export type SupplementMode = z.infer<typeof SupplementModeSchema>;

export const SaveMonthlyLumpSumSchema = z
  .object({
    yearMonth: YearMonthSchema,
    mode: SupplementModeSchema.default('full'),
    amountCents: z.number().int().min(0).optional(),
    inputTotalCents: z.number().int().min(0).optional(),
  })
  .refine((data) => data.amountCents !== undefined || data.inputTotalCents !== undefined, {
    message: '请填写补录金额',
  });

export const LedgerResetRequestSchema = z.object({
  confirmToken: z.literal('CONFIRM_RESET_PERSONAL_LEDGER'),
  idempotencyKey: z.string().min(4).max(120),
  clearBudgets: z.boolean().default(false),
});

export const AiClassifyRequestSchema = z.object({
  title: z.string().trim().min(1).max(160),
  note: z.string().trim().max(200).optional(),
  amountCents: z.number().int().positive().optional(),
  selectedCategoryCode: z.string().optional(),
  selectedSubCategory: z.string().optional(),
});

export const ClientCategoryItemSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(40),
  direction: z.enum(['expense', 'income']).default('expense'),
  subCategories: z.array(z.string().trim().min(1).max(40)).default([]),
});
export type ClientCategoryItem = z.infer<typeof ClientCategoryItemSchema>;

export const VoiceUploadJsonSchema = z.object({
  fileName: z.string().trim().max(120).optional(),
  audioBase64: z.string().min(1),
});

export const VoiceUrlParseRequestSchema = z.object({
  voiceUrl: z.string().url().max(2048),
  categories: z.array(ClientCategoryItemSchema).min(1).max(50),
  entryModule: z.enum(['console', 'plan', 'finance']).default('console'),
  simulateTimeout: z.boolean().optional(),
});
export type VoiceUrlParseRequest = z.infer<typeof VoiceUrlParseRequestSchema>;

export interface ParsedVoiceLedgerItem {
  amount: number | null;
  amountCents: number | null;
  title: string;
  category: string;
  categoryCode: string;
  subCategory: string;
  direction: 'expense' | 'income';
  occurredOn: string;
}

export const VoiceParseRequestSchema = z.object({
  transcript: z.string().trim().min(1).max(500),
  categories: z.array(ClientCategoryItemSchema).max(50).optional(),
  entryModule: z.enum(['console', 'plan', 'finance']).default('console'),
  simulateTimeout: z.boolean().optional(),
});

// Admin B-End Schemas
export const AdminLoginRequestSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(128),
});

export const AdminHighRiskReasonSchema = z.object({
  reason: z.string().trim().min(4, '必须填写操作原因或关联工单号').max(240),
});

export const AdminFreezeUserSchema = AdminHighRiskReasonSchema.extend({
  freeze: z.boolean(),
});

export const AdminUpdateParserTemplateSchema = AdminHighRiskReasonSchema.extend({
  source: z.enum(['wechat_offline', 'alipay_offline']),
  encodingPriority: z.string().trim().min(3).max(80),
  headerRules: z.array(z.string().trim().min(1)).min(3),
  columnMapping: z.record(z.string(), z.string()),
  ignoredStatuses: z.array(z.string().trim()),
});

export const AdminPublishConfigSchema = AdminHighRiskReasonSchema.extend({
  buckets: z.array(BucketRatioItemSchema).length(5),
  disabledCategoryCodes: z.array(z.string()).default([]),
  systemParams: z.object({
    simMaxSalaryCents: z.number().int().positive(),
    simMaxExpenseCents: z.number().int().positive(),
    simMaxYears: z.number().int().min(1).max(30),
    projectWipLimit: z.number().int().min(1).max(10),
    projectStaleDays: z.number().int().min(7).max(180),
    aiMinRecordedDays: z.number().int().min(1).max(28),
    sleepAlertHours: z.number().min(3).max(12),
    renewalAdvanceDays: z.number().int().min(1).max(30),
  }),
});

export const AdminUpdateAiConfigSchema = AdminHighRiskReasonSchema.extend({
  fastModel: z.string().trim().min(2).max(64),
  proModel: z.string().trim().min(2).max(64),
  timeoutMs: z.number().int().min(1000).max(30000),
  emergencyFallback: z.boolean(),
  dailyUserQuota: z.number().int().min(1).max(5000),
  hotwords: z.array(z.string().trim().min(1).max(40)).max(200),
});

export const AdminCreateAnnouncementSchema = AdminHighRiskReasonSchema.extend({
  title: z.string().trim().min(2).max(160),
  announcementType: z.enum(['notice', 'feature', 'import_tip', 'maintenance']),
  position: z.enum(['top_bar', 'modal']).default('top_bar'),
});
