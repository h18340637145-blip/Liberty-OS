import { describe, expect, it } from 'vitest';
import { VoiceParseRequestSchema, isValidIsoDate, splitMemoTranscriptLines } from '../src';

describe('Memo transcript line & date parser', () => {
  it('accepts up to 2000 chars and optional today in VoiceParseRequestSchema', () => {
    const ok = VoiceParseRequestSchema.safeParse({
      transcript: '早饭油条 2元\n'.repeat(120),
      entryModule: 'finance',
      today: '2026-12-05',
    });
    expect(ok.success).toBe(true);

    const tooLong = VoiceParseRequestSchema.safeParse({
      transcript: 'a'.repeat(2001),
      entryModule: 'finance',
    });
    expect(tooLong.success).toBe(false);
  });

  it('inherits standalone date headers and resolves cross-month relative dates without emitting empty date cards', () => {
    const memo = [
      '昨天',
      '超市买菜 45.8',
      '11.29',
      '打车回家 32元；夜宵烧烤 58元',
      '今天买了一根油条花了两块钱',
    ].join('\n');

    const res = splitMemoTranscriptLines(memo, '2026-12-01');
    expect(res).toEqual([
      { clause: '超市买菜 45.8', occurredOn: '2026-11-30' },
      { clause: '打车回家 32元', occurredOn: '2026-11-29' },
      { clause: '夜宵烧烤 58元', occurredOn: '2026-11-29' },
      { clause: '买了一根油条花了两块钱', occurredOn: '2026-12-01' },
    ]);
  });

  it('distinguishes list bullets (1. ), leading short dates (12.3 ), and trailing decimal amounts (12.5)', () => {
    const memo = [
      '1. 午饭 28元',
      '2、买菜 12.5',
      '12.3 早饭豆浆 4.5元',
      '2026/12/04 地铁通勤 6元',
    ].join('\n');

    const res = splitMemoTranscriptLines(memo, '2026-12-05');
    expect(res).toEqual([
      { clause: '午饭 28元', occurredOn: '2026-12-05' },
      { clause: '买菜 12.5', occurredOn: '2026-12-05' },
      { clause: '早饭豆浆 4.5元', occurredOn: '2026-12-03' },
      { clause: '地铁通勤 6元', occurredOn: '2026-12-04' },
    ]);
  });

  it('rolls year back when short month-day is in late previous year relative to early Jan today', () => {
    const res = splitMemoTranscriptLines('12月30日 跨年采购 128元', '2027-01-02');
    expect(res).toEqual([{ clause: '跨年采购 128元', occurredOn: '2026-12-30' }]);
  });

  it('caps output clauses at 30 items', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `消费项${i + 1} 10元`).join('\n');
    expect(splitMemoTranscriptLines(lines, '2026-12-05')).toHaveLength(30);
  });

  it('keeps same-line price predicates and non-numeric remarks attached instead of splitting bogus empty cards', () => {
    const memo = [
      '今天买了一根油条，花了两块钱',
      '买水果 35.8元，手机号[已脱敏手机号]',
      '午饭花了38元，地铁通勤4元',
    ].join('\n');
    expect(splitMemoTranscriptLines(memo, '2026-12-05')).toEqual([
      { clause: '买了一根油条，花了两块钱', occurredOn: '2026-12-05' },
      { clause: '买水果 35.8元，手机号[已脱敏手机号]', occurredOn: '2026-12-05' },
      { clause: '午饭花了38元', occurredOn: '2026-12-05' },
      { clause: '地铁通勤4元', occurredOn: '2026-12-05' },
    ]);
  });

  it('handles weekday-colon date headers, inline hyphen short dates, and calendar ISO validation', () => {
    const memo = [
      '12月1日 周一：',
      '早饭包子 6元',
      '11-30 超市买菜 45.8',
    ].join('\n');
    expect(splitMemoTranscriptLines(memo, '2026-12-05')).toEqual([
      { clause: '早饭包子 6元', occurredOn: '2026-12-01' },
      { clause: '超市买菜 45.8', occurredOn: '2026-11-30' },
    ]);
    expect(isValidIsoDate('2026-12-05')).toBe(true);
    expect(isValidIsoDate('2026-11-31')).toBe(false);
    expect(isValidIsoDate('2026-02-29')).toBe(false);
  });
});
