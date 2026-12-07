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

export const WorkAdvanceCategoryCodeSchema = z.enum([
  'adv_transport',
  'adv_dining',
  'adv_supplies',
  'adv_labor',
]);

export const CreateTransactionSchema = z
  .object({
    idempotencyKey: z.string().trim().min(4).max(120),
    direction: z.enum(['income', 'expense', 'self_transfer']),
    txKind: z.enum(['regular', 'advance_out']).default('regular'),
    linkedTxId: z.string().trim().max(64).nullable().optional(),
    amountCents: z.number().int().positive(),
    categoryCode: z.string().trim().max(40).optional().default(''),
    subCategoryName: z.string().trim().max(40).optional().default(''),
    advanceCategoryCode: WorkAdvanceCategoryCodeSchema.nullable().optional(),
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
    projectId: z.string().trim().max(64).nullable().optional(),
    beneficiary: z.string().trim().max(32).nullable().optional(),
    subscription: z
      .object({
        cycle: z.enum(['monthly', 'quarterly', 'yearly']),
        nextRenewalDate: IsoDateSchema.nullable().optional(),
      })
      .nullable()
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.txKind === 'advance_out') {
      if (data.direction !== 'expense') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['direction'],
          message: '工作垫付须以支出方向记录付款',
        });
      }
      if (!data.advanceCategoryCode) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['advanceCategoryCode'],
          message: '新建工作垫付必须选择专用分类（交通、餐饮、用品或用工）',
        });
      }
    } else {
      if (!data.categoryCode) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['categoryCode'],
          message: '请选择记账分类',
        });
      }
      if (!data.subCategoryName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['subCategoryName'],
          message: '请选择二级分类',
        });
      }
    }
  });

export const ReimburseAdvanceSchema = z
  .object({
    idempotencyKey: z.string().trim().min(4).max(120),
    action: z.enum(['reimburse', 'convert_remainder_to_expense']),
    reimburseAmountCents: z.number().int().positive().optional(),
    receiveAccountId: z.string().trim().min(1).optional(),
    occurredOn: IsoDateSchema.optional(),
    expenseCategoryCode: z.string().trim().min(1).max(40).optional(),
    expenseSubCategoryName: z.string().trim().min(1).max(40).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'convert_remainder_to_expense' && !data.expenseCategoryCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expenseCategoryCode'],
        message: '将剩余垫付转为本人消费时，必须选择一个普通支出分类',
      });
    }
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

export const VoiceEntryModuleSchema = z.enum([
  'console',
  'plan',
  'finance',
  'goals',
  'simulator',
  'family',
  'ai',
  'career',
  'health',
  'notifications',
]);

export const VoiceUrlParseRequestSchema = z.object({
  voiceUrl: z.string().url().max(2048),
  categories: z.array(ClientCategoryItemSchema).min(1).max(50),
  entryModule: VoiceEntryModuleSchema.default('console'),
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
  transcript: z.string().trim().min(1).max(2000),
  categories: z.array(ClientCategoryItemSchema).max(50).optional(),
  entryModule: VoiceEntryModuleSchema.default('console'),
  today: IsoDateSchema.optional(),
  simulateTimeout: z.boolean().optional(),
});

// Stage 2: Life Visions & Multi-Level Goal Tree Schemas (PRD §3)
export const UpsertVisionSchema = z.object({
  dimension: z.enum(['finance', 'career', 'family', 'health']),
  visionStatement: z.string().trim().max(300),
  fiveYearGoal: z.string().trim().max(300),
  targetYear: z.number().int().min(2020).max(2100).nullable().optional(),
});

export const CreateGoalSchema = z
  .object({
    visionId: z.string().trim().max(64).nullable().optional(),
    parentGoalId: z.string().trim().max(64).nullable().optional(),
    level: z.enum(['five_year', 'annual', 'quarterly', 'monthly']),
    scope: z.enum(['personal', 'family']).default('personal'),
    title: z.string().trim().min(1).max(160),
    quantifyByAmount: z.boolean().default(false),
    metricType: z
      .enum(['total_savings_stock', 'period_net_savings', 'income_target', 'qualitative_milestone'])
      .default('qualitative_milestone'),
    targetCents: z.number().int().min(0).nullable().optional(),
    periodKey: z.string().trim().min(4).max(16),
    startDate: IsoDateSchema,
    endDate: IsoDateSchema,
  })
  .superRefine((data, ctx) => {
    if (data.quantifyByAmount) {
      if (data.metricType === 'qualitative_milestone') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['metricType'],
          message: '开启用金额量化后，请选择有效的金额统计口径',
        });
      }
      if (data.targetCents === null || data.targetCents === undefined || data.targetCents <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['targetCents'],
          message: '开启用金额量化后，目标金额必须大于 0',
        });
      }
    }
    if (data.level === 'monthly' && data.startDate.slice(0, 7) !== data.endDate.slice(0, 7)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: '月度目标的起止日期须落在同一个自然月内',
      });
    }
  });

export const UpdateGoalSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  quantifyByAmount: z.boolean().optional(),
  metricType: z
    .enum(['total_savings_stock', 'period_net_savings', 'income_target', 'qualitative_milestone'])
    .optional(),
  targetCents: z.number().int().min(0).nullable().optional(),
  startDate: IsoDateSchema.optional(),
  endDate: IsoDateSchema.optional(),
  status: z.enum(['active', 'completed', 'archived']).optional(),
});

export const SaveGoalCalendarMarksSchema = z.object({
  marks: z
    .array(
      z.object({
        date: IsoDateSchema,
        status: z.enum(['achieved', 'missed', 'unmarked']),
      })
    )
    .min(1)
    .max(31),
});

export const CreateGoalActionSchema = z.object({
  title: z.string().trim().min(1).max(200),
  scheduledDate: IsoDateSchema,
});

export const UpdateGoalActionSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  scheduledDate: IsoDateSchema.optional(),
  status: z.enum(['todo', 'done', 'skipped']).optional(),
});

// Stage 2: Two-Person Family Space Schemas (PRD §6)
export const CreateFamilySpaceSchema = z.object({
  name: z.string().trim().min(1).max(60).default('我们的共同空间'),
  effectiveMonth: YearMonthSchema.optional(),
  jointRentBudgetCents: z.number().int().min(0).nullable().optional(),
});

export const JoinFamilySpaceSchema = z.object({
  inviteCode: z.string().trim().min(4).max(16),
});

export const UpdateFamilySettingsSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  jointRentBudgetCents: z.number().int().min(0).nullable().optional(),
  shareSummaryToAi: z.boolean().optional(),
});

export const CreateFamilyTransactionSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(120),
  amountCents: z.number().int().positive(),
  categoryCode: z.string().trim().min(1).max(40),
  subCategoryName: z.string().trim().min(1).max(40),
  occurredOn: IsoDateSchema,
  payerAccountId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(120),
  note: z.string().trim().max(200).optional(),
});

export const CreateFamilyTransferSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(120),
  fromAccountId: z.string().trim().min(1),
  amountCents: z.number().int().positive(),
  occurredOn: IsoDateSchema,
  relatedJointTxId: z.string().trim().max(64).nullable().optional(),
  note: z.string().trim().max(160).optional(),
});

export const ConfirmFamilyTransferSchema = z.object({
  toAccountId: z.string().trim().min(1),
});

export const CreateFamilyChangeRequestSchema = z.object({
  targetType: z.enum(['joint_transaction', 'internal_transfer']),
  targetId: z.string().trim().min(1).max(64),
  action: z.enum(['update', 'delete']),
  proposedPatch: z
    .object({
      title: z.string().trim().min(1).max(120).optional(),
      amountCents: z.number().int().positive().optional(),
      categoryCode: z.string().trim().min(1).max(40).optional(),
      subCategoryName: z.string().trim().min(1).max(40).optional(),
      occurredOn: IsoDateSchema.optional(),
    })
    .default({}),
  reason: z.string().trim().min(2).max(200),
});

export const ReviewFamilyChangeRequestSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
});

export const UpsertFamilyWishSchema = z.object({
  entryKind: z.enum(['wish', 'monthly_consensus']).default('wish'),
  yearMonth: YearMonthSchema.nullable().optional(),
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().max(600).default(''),
  isShared: z.boolean().default(false),
});

// Stage 2: Liberty AI Monthly Review Schemas (PRD §9)
export const GenerateAiReviewSchema = z.object({
  reviewMonth: YearMonthSchema,
  authorizedScopes: z.array(z.enum(['finance', 'family', 'career', 'health'])).min(1),
  question: z.string().trim().max(300).optional(),
});

export const AdoptAiActionDraftSchema = z.object({
  draftIndex: z.number().int().min(0).max(20),
  title: z.string().trim().min(1).max(200),
  goalId: z.string().trim().min(1).max(64).optional(),
  scheduledDate: IsoDateSchema.optional(),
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

// v1.4 M1: Offline Import Row Mapping, Selection & Lump-Sum Supplement Deduction
export const ConfirmImportJobSchema = z.object({
  selectedRowIds: z.array(z.string().trim().min(1)).min(1),
  paymentMethodAccountMap: z.record(z.string(), z.string().trim().min(1)).optional(),
  rowOverrides: z
    .record(
      z.string(),
      z.object({
        accountId: z.string().trim().min(1).optional(),
        categoryCode: z.string().trim().min(1).max(40).optional(),
        subCategoryName: z.string().trim().min(1).max(40).optional(),
      })
    )
    .optional(),
  deductFromLumpSum: z.boolean().default(false),
});

export const UpdateSubscriptionSchema = z.object({
  status: z.enum(['active', 'cancelled']).optional(),
  nextRenewalDate: IsoDateSchema.nullable().optional(),
  amountCents: z.number().int().positive().optional(),
});

// Stage 3: Career Skills, Learning Outputs & 5-State Personal Projects (PRD §7)
export const UpsertCareerSkillSchema = z.object({
  targetRole: z.string().trim().max(80).default(''),
  transitionMonths: z.number().int().min(1).max(120).nullable().optional(),
  skillName: z.string().trim().min(1).max(64),
  currentLevel: z.number().int().min(1).max(5).default(1),
  targetLevel: z.number().int().min(1).max(5).default(3),
  sortOrder: z.number().int().min(0).max(100).default(0),
});

export const CreateLearningOutputSchema = z.object({
  skillId: z.string().trim().max(64).nullable().optional(),
  title: z.string().trim().min(1).max(160),
  progressPercent: z.number().int().min(0).max(100).default(0),
  artifactUrl: z.string().trim().max(512).nullable().optional(),
  lastStudiedOn: IsoDateSchema.nullable().optional(),
});

export const UpdateLearningOutputSchema = CreateLearningOutputSchema.partial();

export const PersonalProjectStatusSchema = z.enum([
  'ideation',
  'validating',
  'running',
  'paused',
  'archived',
]);

export const CreatePersonalProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  status: PersonalProjectStatusSchema.default('ideation'),
  hypothesis: z.string().trim().max(500).default(''),
  stageFeedback: z.string().trim().max(500).default(''),
  confirmExceedWip: z.boolean().default(false),
});

export const UpdatePersonalProjectSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  status: PersonalProjectStatusSchema.optional(),
  hypothesis: z.string().trim().max(500).optional(),
  stageFeedback: z.string().trim().max(500).optional(),
  confirmExceedWip: z.boolean().default(false),
});

// Stage 3: 168h Schedule Templates, Time Blocks & Daily Health Logs (PRD §8)
export const TimeBlockCategorySchema = z.enum([
  'sleep',
  'work_commute',
  'family_social',
  'chores',
  'autonomous',
]);

export const AutonomousSubTypeSchema = z.enum(['study', 'project', 'exercise', 'rest']);

export const ScheduleTemplateItemSchema = z.object({
  category: TimeBlockCategorySchema,
  subType: AutonomousSubTypeSchema.nullable().optional(),
  startMinute: z.number().int().min(0).max(1439).nullable().optional(),
  endMinute: z.number().int().min(1).max(1440).nullable().optional(),
  durationMinutes: z.number().int().min(1).max(1440),
  label: z.string().trim().max(80).default(''),
});

export const UpsertScheduleTemplateSchema = z.object({
  dayType: z.enum(['workday', 'restday']),
  blocks: z.array(ScheduleTemplateItemSchema).min(1).max(24),
});

export const SaveDailyTimeBlocksSchema = z.object({
  recordDate: IsoDateSchema,
  blocks: z
    .array(
      z.object({
        category: TimeBlockCategorySchema,
        subType: AutonomousSubTypeSchema.nullable().optional(),
        projectId: z.string().trim().max(64).nullable().optional(),
        startMinute: z.number().int().min(0).max(1439).nullable().optional(),
        endMinute: z.number().int().min(1).max(1440).nullable().optional(),
        durationMinutes: z.number().int().min(1).max(1440),
        isOvertime: z.boolean().default(false),
        source: z.enum(['manual', 'voice']).default('manual'),
        note: z.string().trim().max(200).optional(),
      })
    )
    .max(30),
});

export const UpsertDailyHealthLogSchema = z.object({
  recordDate: IsoDateSchema,
  sleepHours: z.number().min(0).max(24).nullable().optional(),
  exerciseSummary: z.string().trim().max(160).default(''),
  exerciseMinutes: z.number().int().min(0).max(1440).default(0),
  energyState: z.enum(['energetic', 'tired', 'sick']).default('energetic'),
  medicalMemo: z.string().trim().max(400).nullable().optional(),
});

// Stage 3: Proactive Notifications & WeChat Subscribe Settings (PRD §10)
export const UpdateAlertSettingsSchema = z.object({
  renewalAdvanceDays: z.number().int().min(1).max(30).optional(),
  runwayWarnMonths: z.number().min(0).max(60).optional(),
  wechatSubEnabled: z.boolean().optional(),
});

export const CreateCustomReminderSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(300).default(''),
  triggerDate: IsoDateSchema,
  targetRoute: z.string().trim().max(200).optional(),
});

export const MarkNotificationsReadSchema = z.object({
  notificationIds: z.array(z.string().trim().min(1)).optional(),
  markAll: z.boolean().default(false),
});
