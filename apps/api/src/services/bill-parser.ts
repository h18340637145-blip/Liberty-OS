import ExcelJS from 'exceljs';
import iconv from 'iconv-lite';

export interface ParserTemplateConfig {
  version: string;
  encodingPriority: string;
  headerRules: string[];
  columnMapping: Record<string, string>;
  ignoredStatuses: string[];
}

export interface ParsedBillRow {
  rowNo: number;
  occurredOn: string | null;
  direction: 'income' | 'expense' | 'neutral';
  amountCents: number;
  counterparty: string;
  goodsDesc: string;
  paymentMethod: string;
  txStatus: string;
  externalTxId: string | null;
  ignored: boolean;
  incomplete: boolean;
}

function detectCsvText(buffer: Buffer, forceEncoding?: 'UTF-8' | 'GBK'): { text: string; encoding: string } {
  if (forceEncoding === 'GBK') {
    return { text: iconv.decode(buffer, 'gbk'), encoding: 'GBK' };
  }
  if (forceEncoding === 'UTF-8') {
    return { text: buffer.toString('utf8').replace(/^\uFEFF/, ''), encoding: 'UTF-8' };
  }
  // Check UTF-8 BOM
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: buffer.toString('utf8').replace(/^\uFEFF/, ''), encoding: 'UTF-8-BOM' };
  }
  const utf8Text = buffer.toString('utf8');
  if (!utf8Text.includes('\uFFFD')) {
    return { text: utf8Text, encoding: 'UTF-8' };
  }
  return { text: iconv.decode(buffer, 'gbk'), encoding: 'GBK' };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parseAmountToCents(raw: string): number {
  const cleaned = raw.replace(/[¥￥,\s]/g, '');
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val <= 0) return 0;
  return Math.round(val * 100);
}

function normalizeDate(raw: string): string | null {
  const m = raw.trim().match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

export async function parseOfflineBillBuffer(params: {
  buffer: Buffer;
  fileFormat: 'csv' | 'xlsx';
  template: ParserTemplateConfig;
  forceEncoding?: 'UTF-8' | 'GBK';
}): Promise<{ detectedEncoding: string; rows: ParsedBillRow[] }> {
  let rawGrid: string[][] = [];
  let detectedEncoding = 'XLSX';

  if (params.fileFormat === 'csv') {
    const decoded = detectCsvText(params.buffer, params.forceEncoding);
    detectedEncoding = decoded.encoding;
    rawGrid = decoded.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map(splitCsvLine);
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(params.buffer as unknown as ExcelJS.Buffer);
    const sheet = wb.worksheets[0];
    if (sheet) {
      sheet.eachRow((row) => {
        const vals = Array.isArray(row.values)
          ? row.values.slice(1).map((v) => (v === null || v === undefined ? '' : String(v).trim()))
          : [];
        if (vals.some((c) => c.length > 0)) {
          rawGrid.push(vals);
        }
      });
    }
  }

  // Locate header row matching template.headerRules
  let headerIdx = -1;
  for (let i = 0; i < rawGrid.length; i++) {
    const row = rawGrid[i] ?? [];
    const matchedCount = params.template.headerRules.filter((h) => row.includes(h)).length;
    if (matchedCount >= Math.min(3, params.template.headerRules.length)) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error('BILL_HEADER_MISMATCH: 未找到匹配当前模板的表头，请确认文件已解压且编码正确');
  }

  const headerRow = rawGrid[headerIdx] ?? [];
  const colIndex = (colKey: string): number => {
    const targetHeader = params.template.columnMapping[colKey];
    if (!targetHeader) return -1;
    return headerRow.findIndex((h) => h === targetHeader);
  };

  const idxDate = colIndex('date');
  const idxDir = colIndex('direction');
  const idxAmt = colIndex('amount');
  const idxCp = colIndex('counterparty');
  const idxGoods = colIndex('goods');
  const idxPay = colIndex('paymentMethod');
  const idxStatus = colIndex('status');
  const idxTxId = colIndex('txId');

  const rows: ParsedBillRow[] = [];
  for (let r = headerIdx + 1; r < rawGrid.length; r++) {
    const cells = rawGrid[r] ?? [];
    const get = (i: number): string => (i >= 0 && i < cells.length ? (cells[i] ?? '').trim() : '');

    const occurredOn = normalizeDate(get(idxDate));
    const dirRaw = get(idxDir);
    const direction: 'income' | 'expense' | 'neutral' =
      dirRaw.includes('支') ? 'expense' : dirRaw.includes('收') ? 'income' : 'neutral';
    const amountCents = parseAmountToCents(get(idxAmt));
    const txStatus = get(idxStatus);
    const ignored =
      direction === 'neutral' ||
      params.template.ignoredStatuses.some((st) => st.length > 0 && txStatus.includes(st));
    const externalTxId = get(idxTxId) || null;
    const incomplete = !occurredOn || amountCents <= 0 || direction === 'neutral';

    rows.push({
      rowNo: r - headerIdx,
      occurredOn,
      direction,
      amountCents,
      counterparty: get(idxCp),
      goodsDesc: get(idxGoods),
      paymentMethod: get(idxPay),
      txStatus,
      externalTxId,
      ignored,
      incomplete,
    });
  }

  return { detectedEncoding, rows };
}
