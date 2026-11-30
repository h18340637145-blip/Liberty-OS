export interface SanitizeResult {
  sanitizedText: string;
  hits: number;
}

/**
 * Strips sensitive personal identifiers (bank card numbers, mainland mobile numbers,
 * long order/transaction serials) before passing text to external LLM services.
 */
export function sanitizeTextForAi(raw: string): SanitizeResult {
  let hits = 0;
  let text = raw;

  // Bank cards (13-19 digits, optionally spaced)
  text = text.replace(/\b(?:\d[ -]?){13,19}\b/g, () => {
    hits += 1;
    return '[已脱敏卡号]';
  });

  // Mainland China mobile numbers
  text = text.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, () => {
    hits += 1;
    return '[已脱敏手机号]';
  });

  // Long alphanumeric order/transaction IDs (>= 12 chars containing digits)
  text = text.replace(/\b[A-Za-z0-9_-]{12,}\b/g, (match) => {
    if (/\d{6,}/.test(match)) {
      hits += 1;
      return '[已脱敏单号]';
    }
    return match;
  });

  return { sanitizedText: text.trim(), hits };
}

export function maskOpenid(openid: string): string {
  if (openid.length <= 8) return `${openid.slice(0, 2)}***`;
  return `${openid.slice(0, 5)}***${openid.slice(-4)}`;
}
