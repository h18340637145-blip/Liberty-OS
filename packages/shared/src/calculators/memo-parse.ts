export const MAX_MEMO_PARSE_CHARS = 2000;
export const MAX_MEMO_CLAUSES = 30;

export interface MemoClauseItem {
  clause: string;
  occurredOn: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidCalendarYmd(year, month, day)) return null;
  return { year, month, day };
}

export function isValidIsoDate(iso: string): boolean {
  return parseIsoParts(iso) !== null;
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function shiftIsoDate(baseIso: string, deltaDays: number): string {
  const parts = parseIsoParts(baseIso);
  if (!parts) return baseIso;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function resolveRelativeKeyword(word: string, todayIso: string): string | null {
  if (word === '今天' || word === '今日') return todayIso;
  if (word === '昨天' || word === '昨日') return shiftIsoDate(todayIso, -1);
  if (word === '前天') return shiftIsoDate(todayIso, -2);
  return null;
}

function resolveMonthDayIso(month: number, day: number, todayIso: string): string | null {
  const today = parseIsoParts(todayIso);
  const baseYear = today ? today.year : 2026;
  const candidateUtc = Date.UTC(baseYear, month - 1, day);
  const todayUtc = today ? Date.UTC(today.year, today.month - 1, today.day) : candidateUtc;
  // If short M/D appears > 30 days ahead of today (e.g. "12月30日" pasted on "2027-01-02"), roll back one year
  const targetYear = candidateUtc - todayUtc > 30 * 86_400_000 ? baseYear - 1 : baseYear;
  if (!isValidCalendarYmd(targetYear, month, day)) return null;
  return `${targetYear}-${pad2(month)}-${pad2(day)}`;
}

function stripLeadingListBullet(line: string): string {
  return line.replace(/^(?:\d{1,2}(?:\.\s+|[)）、]\s*)|[-*•·]\s*)/, '').trim();
}

function matchStandaloneDateHeader(line: string, todayIso: string): string | null {
  const cleaned = line
    .replace(/[:：]\s*$/, '')
    .replace(/\s*(?:周[一二三四五六日天]|星期[一二三四五六日天])\s*$/, '')
    .replace(/[:：]\s*$/, '')
    .trim();

  const rel = resolveRelativeKeyword(cleaned, todayIso);
  if (rel) return rel;

  const fullMatch = cleaned.match(/^(\d{4})[-/年](0?[1-9]|1[0-2])[-/月](0?[1-9]|[12]\d|3[01])日?$/);
  if (fullMatch?.[1] && fullMatch[2] && fullMatch[3]) {
    const y = Number(fullMatch[1]);
    const mo = Number(fullMatch[2]);
    const d = Number(fullMatch[3]);
    return isValidCalendarYmd(y, mo, d) ? `${y}-${pad2(mo)}-${pad2(d)}` : null;
  }

  const mdCnMatch = cleaned.match(/^(0?[1-9]|1[0-2])月(0?[1-9]|[12]\d|3[01])[日号]?$/);
  if (mdCnMatch?.[1] && mdCnMatch[2]) {
    return resolveMonthDayIso(Number(mdCnMatch[1]), Number(mdCnMatch[2]), todayIso);
  }

  const mdSepMatch = cleaned.match(/^(0?[1-9]|1[0-2])[./-](0?[1-9]|[12]\d|3[01])$/);
  if (mdSepMatch?.[1] && mdSepMatch[2]) {
    return resolveMonthDayIso(Number(mdSepMatch[1]), Number(mdSepMatch[2]), todayIso);
  }

  return null;
}

function extractLeadingDatePrefix(
  segment: string,
  todayIso: string
): { dateIso: string; rest: string } | null {
  const fullPrefix = segment.match(
    /^(\d{4})[-/年](0?[1-9]|1[0-2])[-/月](0?[1-9]|[12]\d|3[01])日?(?:\s*(?:周[一二三四五六日天]|星期[一二三四五六日天]))?(?:[:：\s]+|(?=[^\d]))(.*)$/
  );
  if (fullPrefix?.[1] && fullPrefix[2] && fullPrefix[3] && fullPrefix[4] !== undefined) {
    const y = Number(fullPrefix[1]);
    const mo = Number(fullPrefix[2]);
    const d = Number(fullPrefix[3]);
    const rest = fullPrefix[4].trim();
    if (rest && isValidCalendarYmd(y, mo, d)) {
      return { dateIso: `${y}-${pad2(mo)}-${pad2(d)}`, rest };
    }
  }

  const cnMdPrefix = segment.match(
    /^(0?[1-9]|1[0-2])月(0?[1-9]|[12]\d|3[01])[日号]?(?:\s*(?:周[一二三四五六日天]|星期[一二三四五六日天]))?(?:[:：\s]+|(?=[^\d]))(.*)$/
  );
  if (cnMdPrefix?.[1] && cnMdPrefix[2] && cnMdPrefix[3] !== undefined) {
    const iso = resolveMonthDayIso(Number(cnMdPrefix[1]), Number(cnMdPrefix[2]), todayIso);
    const rest = cnMdPrefix[3].trim();
    if (iso && rest && !/^(?:元|块|块钱|毛|角|分)/.test(rest)) {
      return { dateIso: iso, rest };
    }
  }

  // Short M.D / M/D / M-D prefix MUST be followed by whitespace/colon and non-currency text so "12.5元" is never a date
  const shortMdPrefix = segment.match(/^(0?[1-9]|1[0-2])[./-](0?[1-9]|[12]\d|3[01])[:：\s]+(.*)$/);
  if (shortMdPrefix?.[1] && shortMdPrefix[2] && shortMdPrefix[3] !== undefined) {
    const iso = resolveMonthDayIso(Number(shortMdPrefix[1]), Number(shortMdPrefix[2]), todayIso);
    const rest = shortMdPrefix[3].trim();
    if (iso && rest && !/^(?:元|块|块钱|毛|角|分|\d)/.test(rest)) {
      return { dateIso: iso, rest };
    }
  }

  const relPrefix = segment.match(/^(今天|今日|昨天|昨日|前天)(?:[:：\s]+|(?=[\u4e00-\u9fa5A-Za-z]))(.*)$/);
  if (relPrefix?.[1] && relPrefix[2] !== undefined) {
    const iso = resolveRelativeKeyword(relPrefix[1], todayIso);
    const rest = relPrefix[2].trim();
    if (iso && rest) {
      return { dateIso: iso, rest };
    }
  }

  return null;
}

function splitSentenceByCommaPreservingRemarks(sentence: string): string[] {
  const parts = sentence
    .split(/[，,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length <= 1) return parts;

  const merged: string[] = [];
  const purePricePredicate =
    /^(?:花了?|一共|合计|共计|总计|付了?|消费了?|用了?)\s*[0-9零一二两三四五六七八九十百千万]+(?:\.[0-9]+)?\s*(?:元|块|块钱|毛|角|分|万)?$/;

  for (const part of parts) {
    if (merged.length > 0) {
      const hasAnyNumber = /[0-9零一二两三四五六七八九十百千万]/.test(part);
      if (!hasAnyNumber || purePricePredicate.test(part)) {
        merged[merged.length - 1] = `${merged[merged.length - 1]}，${part}`;
        continue;
      }
    }
    merged.push(part);
  }
  return merged;
}

export function splitMemoTranscriptLines(rawText: string, todayIso: string): MemoClauseItem[] {
  const safeToday = parseIsoParts(todayIso) ? todayIso : '2026-01-01';
  const rawLines = rawText
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '')
    .split(/\r?\n/);

  let rollingDate = safeToday;
  const out: MemoClauseItem[] = [];

  for (const rawLine of rawLines) {
    if (out.length >= MAX_MEMO_CLAUSES) break;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const unbulleted = stripLeadingListBullet(trimmed);
    if (!unbulleted) continue;

    const headerDate = matchStandaloneDateHeader(unbulleted, safeToday);
    if (headerDate) {
      rollingDate = headerDate;
      continue;
    }

    let lineDate = rollingDate;
    let body = unbulleted;
    const linePrefix = extractLeadingDatePrefix(body, safeToday);
    if (linePrefix) {
      lineDate = linePrefix.dateIso;
      // Inline date on a line scopes to this line (sub-clauses on the same line inherit lineDate)
      body = linePrefix.rest;
    }

    const hardSentences = body
      .split(/[；;。！!]+|然后(?=又?花|收到|打车|工资)|(?<=元|块钱)又(?=花|收到|打车)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const subClauses = hardSentences.flatMap(splitSentenceByCommaPreservingRemarks);

    for (const sub of subClauses) {
      if (out.length >= MAX_MEMO_CLAUSES) break;
      const cleanedSub = stripLeadingListBullet(sub);
      if (!cleanedSub) continue;

      const subHeader = matchStandaloneDateHeader(cleanedSub, safeToday);
      if (subHeader) {
        lineDate = subHeader;
        continue;
      }

      const subPrefix = extractLeadingDatePrefix(cleanedSub, safeToday);
      if (subPrefix) {
        lineDate = subPrefix.dateIso;
        out.push({ clause: subPrefix.rest, occurredOn: lineDate });
      } else {
        out.push({ clause: cleanedSub, occurredOn: lineDate });
      }
    }
  }

  return out;
}
