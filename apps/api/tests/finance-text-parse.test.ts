import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { type DbAdapter, createPgliteAdapter } from '../src/db/client';

describe('Finance memo text paste AI & deterministic split-card pipeline', () => {
  let db: DbAdapter;
  let app: ReturnType<typeof createApp>;
  let authHeader: Record<string, string>;
  let accountId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'liberty_test_mp_jwt_secret_32chars_min';
    process.env.ADMIN_JWT_SECRET = 'liberty_test_admin_jwt_secret_32chars_min';
    process.env.ADMIN_USERNAME = 'admin';
    delete process.env.ZHIPU_API_KEY;

    db = await createPgliteAdapter('memory://');
    app = createApp(db);

    const loginRes = await app.request('/api/v1/auth/wechat-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devOpenid: 'oWxMemoPaste_U01' }),
    });
    const loginJson = (await loginRes.json()) as { accessToken: string };
    authHeader = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginJson.accessToken}`,
    };

    const accRes = await app.request('/api/v1/accounts', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ name: '招商银行储蓄卡', accountType: 'debit_card', initialBalanceCents: 100_000 }),
    });
    accountId = ((await accRes.json()) as { id: string }).id;
  });

  afterAll(async () => {
    await db.close();
  });

  it('parses "今天买了一根油条花了两块钱" into a single 200-cent dining expense card ignoring item quantity', async () => {
    const res = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '今天买了一根油条花了两块钱',
        entryModule: 'finance',
        today: '2026-12-05',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      cards: Array<{
        cardId: string;
        recordType: string;
        amountCents: number;
        categoryCode: string;
        subCategory: string;
        occurredOn: string;
        isComplete: boolean;
      }>;
    };
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({
      recordType: 'expense',
      amountCents: 200,
      categoryCode: 'dining',
      subCategory: '日常用餐',
      occurredOn: '2026-12-05',
      isComplete: true,
    });
  });

  it('parses multi-line cross-day memo notes (<2000 chars), strips PII, restricts finance entry to expense/income, and saves idempotently', async () => {
    const memo = [
      '12月1日',
      '1. 早餐两根油条一碗豆浆一共6块5',
      '2. 地铁通勤 4元',
      '昨天',
      '买水果 35.8元，手机号13812345678',
      '今天 收到月薪到账 12000元',
    ].join('\n');

    const res = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: memo,
        entryModule: 'finance',
        today: '2026-12-05',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      sanitizedTranscript: string;
      cards: Array<{
        cardId: string;
        recordType: 'expense' | 'income';
        title: string;
        amountCents: number;
        categoryCode: string;
        subCategory: string;
        occurredOn: string;
        isComplete: boolean;
      }>;
    };

    expect(body.sanitizedTranscript).not.toContain('13812345678');
    expect(body.cards).toHaveLength(4);
    expect(body.cards[0]).toMatchObject({ recordType: 'expense', amountCents: 650, categoryCode: 'dining', occurredOn: '2026-12-01' });
    expect(body.cards[1]).toMatchObject({ recordType: 'expense', amountCents: 400, categoryCode: 'transport', occurredOn: '2026-12-01' });
    expect(body.cards[2]).toMatchObject({ recordType: 'expense', amountCents: 3580, categoryCode: 'dining', occurredOn: '2026-12-04' });
    expect(body.cards[3]).toMatchObject({ recordType: 'income', amountCents: 1_200_000, categoryCode: 'salary', occurredOn: '2026-12-05' });

    for (const c of body.cards) {
      const txRes = await app.request('/api/v1/transactions', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          idempotencyKey: `ai_text_${c.cardId}`,
          direction: c.recordType,
          amountCents: c.amountCents,
          categoryCode: c.categoryCode,
          subCategoryName: c.subCategory,
          occurredOn: c.occurredOn,
          accountId,
          title: c.title,
          source: 'manual',
        }),
      });
      expect(txRes.status).toBe(201);
    }

    const dupRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: `ai_text_${body.cards[0]!.cardId}`,
        direction: body.cards[0]!.recordType,
        amountCents: body.cards[0]!.amountCents,
        categoryCode: body.cards[0]!.categoryCode,
        subCategoryName: body.cards[0]!.subCategory,
        occurredOn: body.cards[0]!.occurredOn,
        accountId,
        title: body.cards[0]!.title,
        source: 'manual',
      }),
    });
    expect(dupRes.status).toBe(200);
    expect(((await dupRes.json()) as { idempotentHit: boolean }).idempotentHit).toBe(true);
  });

  it('sends max_tokens=2048 to Zhipu LLM and enforces <=30 expense/income cards in finance entryModule', async () => {
    vi.stubEnv('ZHIPU_API_KEY', 'zhipu_test_key_memo');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                cards: [
                  { recordType: 'profile_draft', title: '误判计划', amountYuan: 9000 },
                  ...Array.from({ length: 34 }, (_, i) => ({
                    recordType: i === 0 ? 'income' : 'expense',
                    title: i === 0 ? '兼职稿费' : `备忘消费_${i}`,
                    amountYuan: i === 0 ? 500 : 12.5,
                    categoryCode: i === 0 ? 'side_income' : 'dining',
                    subCategory: i === 0 ? '副业收入' : '日常用餐',
                    occurredOn: '2026-12-03',
                  })),
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 300, completion_tokens: 600 },
      })
    );

    try {
      const res = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '备忘录批量粘贴35条记录',
          entryModule: 'finance',
          today: '2026-12-05',
        }),
      });
      expect(res.status).toBe(200);

      const reqInit = fetchSpy.mock.calls[0]?.[1];
      const sentPayload = JSON.parse(String(reqInit?.body ?? '{}')) as { max_tokens?: number };
      expect(sentPayload.max_tokens).toBe(2048);

      const body = (await res.json()) as {
        cards: Array<{ recordType: string; occurredOn: string }>;
      };
      expect(body.cards).toHaveLength(30);
      expect(body.cards.every((c) => c.recordType === 'expense' || c.recordType === 'income')).toBe(true);
      expect(body.cards[0]?.recordType).toBe('income');
      expect(body.cards[0]?.occurredOn).toBe('2026-12-03');
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('handles folded-comma spoken dimes, bare "共/总计" predicates, >120-char titles, invalid LLM dates, and LLM timeout fallback', async () => {
    const verboseRemark = '备忘详情补充说明'.repeat(16);
    const memo = [
      '早餐两根油条一共六块五，手机号13812345678',
      '买菜，总计45.8',
      `超市大采购花了88元，${verboseRemark}`,
    ].join('\n');

    const res = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: memo,
        entryModule: 'finance',
        today: '2026-12-05',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      cards: Array<{
        cardId: string;
        recordType: 'expense' | 'income';
        title: string;
        amountCents: number;
        categoryCode: string;
        subCategory: string;
        occurredOn: string;
      }>;
    };
    expect(body.cards).toHaveLength(3);
    expect(body.cards[0]?.amountCents).toBe(650);
    expect(body.cards[1]?.amountCents).toBe(4580);
    expect(body.cards[2]?.amountCents).toBe(8800);
    expect(body.cards[2]!.title.length).toBeLessThanOrEqual(120);

    // Long-remark card must pass CreateTransactionSchema (<=120 chars) cleanly
    const txRes = await app.request('/api/v1/transactions', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        idempotencyKey: `ai_text_${body.cards[2]!.cardId}`,
        direction: body.cards[2]!.recordType,
        amountCents: body.cards[2]!.amountCents,
        categoryCode: body.cards[2]!.categoryCode,
        subCategoryName: body.cards[2]!.subCategory,
        occurredOn: body.cards[2]!.occurredOn,
        accountId,
        title: body.cards[2]!.title,
        source: 'manual',
      }),
    });
    expect(txRes.status).toBe(201);

    // Verify invalid LLM calendar date ("2026-02-29") falls back to today, and timeout degrades to multi-card rules
    vi.stubEnv('ZHIPU_API_KEY', 'zhipu_test_key_edge');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      recordType: 'expense',
                      title: '油条早餐',
                      amountYuan: 2,
                      categoryCode: 'dining',
                      subCategory: '日常用餐',
                      occurredOn: '2026-02-29',
                    },
                  ],
                }),
              },
            },
          ],
        })
      )
      .mockRejectedValueOnce(new Error('AbortError: Zhipu timeout'));

    try {
      const badDateRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '油条早餐 2元',
          entryModule: 'finance',
          today: '2026-12-05',
        }),
      });
      const badDateBody = (await badDateRes.json()) as { cards: Array<{ occurredOn: string }> };
      expect(badDateBody.cards[0]?.occurredOn).toBe('2026-12-05');

      const timeoutRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '12月2日 早饭油条 2元\n昨天 打车 18元',
          entryModule: 'finance',
          today: '2026-12-05',
        }),
      });
      const timeoutBody = (await timeoutRes.json()) as {
        degraded: boolean;
        cards: Array<{ amountCents: number; occurredOn: string }>;
      };
      expect(timeoutBody.degraded).toBe(true);
      expect(timeoutBody.cards).toHaveLength(2);
      expect(timeoutBody.cards[0]).toMatchObject({ amountCents: 200, occurredOn: '2026-12-02' });
      expect(timeoutBody.cards[1]).toMatchObject({ amountCents: 1800, occurredOn: '2026-12-04' });
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('supports Zhipu LLM + multi-line heuristic split-cards across all remaining voice/text modules (goals, simulator, family, career, health, ai, notifications)', async () => {
    // 1) Heuristic multi-line splitting without ZHIPU_API_KEY
    const goalsRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '1. 年度目标存下10万\n2. 本月坚持每周慢跑三次',
        entryModule: 'goals',
        today: '2026-12-06',
      }),
    });
    const goalsBody = (await goalsRes.json()) as {
      cards: Array<{ recordType: string; amountCents: number | null; stage2Draft?: { goalLevel?: string } }>;
    };
    expect(goalsBody.cards).toHaveLength(2);
    expect(goalsBody.cards[0]).toMatchObject({
      recordType: 'goal_draft',
      amountCents: 10_000_000,
      stage2Draft: { goalLevel: 'annual' },
    });
    expect(goalsBody.cards[1]).toMatchObject({
      recordType: 'goal_draft',
      amountCents: null,
      stage2Draft: { goalLevel: 'monthly' },
    });

    const notifRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '2026-12-20 续缴年度重疾险\n明天复盘季度预算',
        entryModule: 'notifications',
        today: '2026-12-06',
      }),
    });
    const notifBody = (await notifRes.json()) as {
      cards: Array<{ recordType: string; stage2Draft?: { triggerDate?: string } }>;
    };
    expect(notifBody.cards).toHaveLength(2);
    expect(notifBody.cards[0]).toMatchObject({
      recordType: 'reminder_draft',
      stage2Draft: { triggerDate: '2026-12-20' },
    });

    // 2) Zhipu LLM structured parsing + safe value clamping on non-finance modules
    vi.stubEnv('ZHIPU_API_KEY', 'zhipu_test_all_modules');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      title: '停薪半年情景推演',
                      amountYuan: 15000,
                      simulatorYears: 99,
                      simulatorUnemployedMonths: 6,
                    },
                  ],
                }),
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      title: '昨晚睡了7.5小时，夜跑40分钟',
                      sleepHours: 30,
                      exerciseMinutes: 40,
                    },
                  ],
                }),
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      title: '缴物业费提醒',
                      triggerDate: '2026-11-31',
                    },
                  ],
                }),
              },
            },
          ],
        })
      );

    try {
      const simRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '假设月薪15000，停薪6个月，推演99年',
          entryModule: 'simulator',
          today: '2026-12-06',
        }),
      });
      const simBody = (await simRes.json()) as {
        degraded: boolean;
        cards: Array<{ recordType: string; stage2Draft?: { simulatorYears?: number; simulatorUnemployedMonths?: number } }>;
      };
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(simBody.degraded).toBe(false);
      expect(simBody.cards[0]).toMatchObject({
        recordType: 'simulator_draft',
        stage2Draft: { simulatorYears: 10, simulatorUnemployedMonths: 6 },
      });

      const healthRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '昨晚睡了30小时，夜跑40分钟',
          entryModule: 'health',
          today: '2026-12-06',
        }),
      });
      const healthBody = (await healthRes.json()) as {
        cards: Array<{ recordType: string; stage2Draft?: { sleepHours?: number; exerciseMinutes?: number } }>;
      };
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(healthBody.cards[0]).toMatchObject({
        recordType: 'health_draft',
        stage2Draft: { sleepHours: 24, exerciseMinutes: 40 },
      });

      const badRemRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '2026-11-31 缴物业费',
          entryModule: 'notifications',
          today: '2026-12-06',
        }),
      });
      const badRemBody = (await badRemRes.json()) as {
        cards: Array<{ recordType: string; stage2Draft?: { triggerDate?: string } }>;
      };
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(badRemBody.cards[0]).toMatchObject({
        recordType: 'reminder_draft',
        stage2Draft: { triggerDate: '2026-12-06' },
      });
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('preserves module-safe non-ledger drafts on simulateTimeout and guards null/unknown Zhipu fields', async () => {
    // 1) simulateTimeout on read-only simulator & goals must NEVER leak ledger expense cards
    const simDegradedRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '假设未来6年月薪15000元',
        entryModule: 'simulator',
        today: '2026-12-06',
        simulateTimeout: true,
      }),
    });
    const simDegradedBody = (await simDegradedRes.json()) as {
      degraded: boolean;
      cards: Array<{ recordType: string; targetModule: string }>;
    };
    expect(simDegradedBody.degraded).toBe(true);
    expect(simDegradedBody.cards[0]?.recordType).toBe('simulator_draft');
    expect(simDegradedBody.cards[0]?.targetModule).toBe('simulator');

    const goalsDegradedRes = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({
        transcript: '年度存下10万\n每月阅读两本书',
        entryModule: 'goals',
        today: '2026-12-06',
        simulateTimeout: true,
      }),
    });
    const goalsDegradedBody = (await goalsDegradedRes.json()) as {
      degraded: boolean;
      cards: Array<{ recordType: string }>;
    };
    expect(goalsDegradedBody.degraded).toBe(true);
    expect(goalsDegradedBody.cards).toHaveLength(2);
    expect(goalsDegradedBody.cards.every((c) => c.recordType === 'goal_draft')).toBe(true);

    // 2) Null numeric fields, unknown family categoryCode, and invalid month 2026-13 from Zhipu
    vi.stubEnv('ZHIPU_API_KEY', 'zhipu_test_null_guards');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      title: '调整假设月薪18000',
                      amountYuan: 18000,
                      simulatorYears: null,
                      simulatorUnemployedMonths: null,
                    },
                  ],
                }),
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [{ title: '阅读架构论文', durationMinutes: null }],
                }),
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      title: '共同盒马买菜 128 元',
                      familyEntryKind: 'joint_bill',
                      amountYuan: 128,
                      categoryCode: 'groceries_unknown',
                      subCategory: '未知子类',
                    },
                  ],
                }),
              },
            },
          ],
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  cards: [
                    {
                      recordType: 'profile_draft',
                      title: '更新个人月薪',
                      displayName: '林远',
                      amountYuan: 15000,
                      salaryEffectiveMonth: '2026-13',
                    },
                  ],
                }),
              },
            },
          ],
        })
      );

    try {
      const simNullRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '调整假设月薪18000',
          entryModule: 'simulator',
          today: '2026-12-06',
        }),
      });
      const simNullBody = (await simNullRes.json()) as {
        cards: Array<{ stage2Draft?: { simulatorYears?: number; simulatorUnemployedMonths?: number } }>;
      };
      expect(simNullBody.cards[0]?.stage2Draft).toMatchObject({
        simulatorYears: 5,
        simulatorUnemployedMonths: 0,
      });

      const careerNullRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '阅读架构论文',
          entryModule: 'career',
          today: '2026-12-06',
        }),
      });
      const careerNullBody = (await careerNullRes.json()) as {
        cards: Array<{ stage2Draft?: { durationMinutes?: number } }>;
      };
      expect(careerNullBody.cards[0]?.stage2Draft?.durationMinutes).toBe(60);

      const famCatRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '共同盒马买菜 128 元',
          entryModule: 'family',
          today: '2026-12-06',
        }),
      });
      const famCatBody = (await famCatRes.json()) as {
        cards: Array<{ categoryCode: string; subCategory: string }>;
      };
      expect(famCatBody.cards[0]?.categoryCode).toBe('dining');

      const planMonthRes = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({
          transcript: '我叫林远，月薪15000',
          entryModule: 'plan',
          today: '2026-12-06',
        }),
      });
      const planMonthBody = (await planMonthRes.json()) as {
        cards: Array<{ profileDraft?: { salaryEffectiveMonth?: string } }>;
      };
      expect(planMonthBody.cards[0]?.profileDraft?.salaryEffectiveMonth).toBe('2026-12');
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('extracts memo-style "事项-金额 / 事项：金额 / 事项金额 / ¥金额" amounts and strips them from card titles', async () => {
    const memo = ['猫保险-20', '猫粮：59.9', '午饭25', '¥18 咖啡', '打车 - 32.5', '地铁通勤 4元', 'GPT4 订阅'].join('\n');
    const res = await app.request('/api/v1/ai/voice-parse', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ transcript: memo, entryModule: 'finance', today: '2026-12-10' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      cards: Array<{ title: string; amountCents: number | null; categoryCode: string; isComplete: boolean }>;
    };
    expect(body.cards.map((c) => [c.title, c.amountCents])).toEqual([
      ['猫保险', 2000],
      ['猫粮', 5990],
      ['午饭', 2500],
      ['咖啡', 1800],
      ['打车', 3250],
      ['地铁通勤', 400],
      ['GPT4 订阅', null],
    ]);
    expect(body.cards[0]).toMatchObject({ categoryCode: 'insurance', isComplete: true });
    expect(body.cards[6]?.isComplete).toBe(false);
  });

  it('recovers amount from LLM titles like "猫保险-20" when the model returns amountYuan null', async () => {
    vi.stubEnv('ZHIPU_API_KEY', 'zhipu_test_key_title_amount');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                cards: [
                  { recordType: 'expense', title: '猫保险-20', amountYuan: null, categoryCode: 'insurance', subCategory: '本人' },
                  { recordType: 'expense', title: '打车 26元', amountYuan: 26, categoryCode: 'transport', subCategory: '打车' },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 60 },
      })
    );
    try {
      const res = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ transcript: '猫保险-20\n打车 26元', entryModule: 'finance', today: '2026-12-10' }),
      });
      const body = (await res.json()) as {
        cards: Array<{ title: string; amountCents: number | null; isComplete: boolean }>;
      };
      expect(body.cards[0]).toMatchObject({ title: '猫保险', amountCents: 2000, isComplete: true });
      expect(body.cards[1]).toMatchObject({ title: '打车', amountCents: 2600 });
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it.each(['rules', 'model without amounts'])('preserves hyphenated identifiers in %s', async (mode) => {
    const lines = ['猫保险-20', '订阅GPT-4', '型号A-123', '订阅GPT-4 20元', '午饭25'];
    const fetchSpy = mode === 'model without amounts'
      ? vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
          choices: [{ message: { content: JSON.stringify({
            cards: lines.map((title) => ({
              recordType: 'expense',
              title,
              amountYuan: null,
              categoryCode: 'dining',
              subCategory: '日常用餐',
            })),
          }) } }],
          usage: { prompt_tokens: 50, completion_tokens: 60 },
        }))
      : null;
    if (fetchSpy) vi.stubEnv('ZHIPU_API_KEY', 'zhipu_test_key_identifier');
    try {
      const res = await app.request('/api/v1/ai/voice-parse', {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ transcript: lines.join('\n'), entryModule: 'finance', today: '2026-12-10' }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        degraded: boolean;
        cards: Array<{ title: string; amountCents: number | null; isComplete: boolean; missingFields: string[] }>;
      };
      if (fetchSpy) {
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(body.degraded).toBe(false);
      }
      expect(body.cards.map((c) => [c.title, c.amountCents])).toEqual([
        ['猫保险', 2000],
        ['订阅GPT-4', null],
        ['型号A-123', null],
        ['订阅GPT-4', 2000],
        ['午饭', 2500],
      ]);
      for (const c of body.cards.slice(1, 3)) {
        expect(c.isComplete).toBe(false);
        expect(c.missingFields).toContain('amountCents');
      }
    } finally {
      fetchSpy?.mockRestore();
      vi.unstubAllEnvs();
    }
  });

});
