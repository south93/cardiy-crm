import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';

/** Các sheet của file AppSheet được dùng khi nhập toàn bộ (bỏ qua BÁO CÁO LX, LOC_BAN_HANG, TAO_DON, CHI_NHANH, USER) */
export const LEGACY_SHEETS = ['KHACH_HANG', 'XE', 'NCC', 'SAN_PHAM', 'TON_KHO', 'LO_DATE', 'DON_HANG', 'DON_HANG_CT', 'THU_CHI', 'LICH_SUA_CHUA', 'LICH_GOI'] as const;
export type LegacySheet = (typeof LEGACY_SHEETS)[number];

export interface SheetTable {
  headers: string[];
  /** Mỗi dòng là mảng chuỗi theo thứ tự cột (dòng trống bị bỏ) */
  rows: string[][];
  /** Số dòng trong file của từng dòng trên (để báo lỗi đúng dòng) */
  lines: number[];
}

export type LegacyWorkbook = Partial<Record<LegacySheet, SheetTable>>;

const pad = (n: number) => String(n).padStart(2, '0');

/** Giá trị ô → chuỗi: ngày thành "dd/mm/yyyy" (giờ khác 0 thì thêm " HH:mm:ss"), số giữ nguyên */
export function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    // ExcelJS trả ngày theo UTC (giá trị trong file không có múi giờ)
    const d = `${pad(v.getUTCDate())}/${pad(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`;
    const h = v.getUTCHours() + v.getUTCMinutes() + v.getUTCSeconds();
    return h ? `${d} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}:${pad(v.getUTCSeconds())}` : d;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'object') {
    if ('richText' in v)
      return v.richText
        .map((t) => t.text)
        .join('')
        .trim();
    if ('text' in v && typeof v.text === 'string') return v.text.trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('error' in v) return '';
  }
  return String(v).trim();
}

/** Đọc file .xlsx theo luồng (không nạp cả file vào bộ nhớ), chỉ giữ các sheet cần nhập */
export async function readLegacyWorkbook(buf: Buffer): Promise<LegacyWorkbook> {
  try {
    const out = await readStreaming(buf);
    // Không nhận ra sheet nào (tên sheet chưa đọc được khi gặp dữ liệu) → đọc cả file
    if (Object.keys(out).length) return out;
    return await readWhole(buf);
  } catch {
    // Một số file (VD do thư viện khác ghi) đặt dữ liệu sheet trước workbook.xml: luồng đọc không xử lý được → đọc cả file
    return readWhole(buf);
  }
}

function pushRow(t: SheetTable, raw: ExcelJS.CellValue[], line: number) {
  // row.values là mảng thưa (ô trống = lỗ, chỉ số bắt đầu từ 1); đủ số cột theo tiêu đề
  const values = Array.from({ length: Math.max(0, raw.length - 1, t.headers.length) }, (_, i) => cellText(raw[i + 1]));
  if (!t.headers.length) {
    t.headers = values;
    return;
  }
  if (!values.some(Boolean)) return;
  t.rows.push(values);
  t.lines.push(line);
}

async function readWhole(buf: Buffer): Promise<LegacyWorkbook> {
  const wanted = new Set<string>(LEGACY_SHEETS);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: LegacyWorkbook = {};
  for (const ws of wb.worksheets) {
    const name = ws.name.trim().toUpperCase();
    if (!wanted.has(name)) continue;
    const t: SheetTable = { headers: [], rows: [], lines: [] };
    ws.eachRow((row, n) => pushRow(t, row.values as ExcelJS.CellValue[], n));
    out[name as LegacySheet] = t;
  }
  return out;
}

async function readStreaming(buf: Buffer): Promise<LegacyWorkbook> {
  const wanted = new Set<string>(LEGACY_SHEETS);
  const out: LegacyWorkbook = {};
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(buf), { sharedStrings: 'cache', styles: 'cache', hyperlinks: 'ignore', worksheets: 'emit', entries: 'emit' });
  for await (const ws of reader) {
    const name = ((ws as unknown as { name?: string }).name ?? '').trim().toUpperCase();
    if (!wanted.has(name)) {
      // Phải đọc hết luồng của sheet bỏ qua
      for await (const _row of ws) void _row;
      continue;
    }
    const t: SheetTable = { headers: [], rows: [], lines: [] };
    for await (const row of ws) pushRow(t, row.values as ExcelJS.CellValue[], row.number);
    out[name as LegacySheet] = t;
  }
  return out;
}

/** Tra cột theo tên tiêu đề (không phân biệt hoa thường) */
export function columns(t: SheetTable) {
  const idx = new Map(t.headers.map((h, i) => [h.trim().toLowerCase(), i]));
  return (row: string[], name: string) => {
    const i = idx.get(name.toLowerCase());
    return i === undefined ? '' : (row[i] ?? '').trim();
  };
}

/** Đọc mọi sheet của một file .xlsx nhỏ (nhập khách / xe từ một bảng): tên sheet + tiêu đề + dòng */
export async function readXlsxTables(buf: Buffer): Promise<{ name: string; headers: string[]; rows: string[][] }[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb.worksheets.map((ws) => {
    const t: SheetTable = { headers: [], rows: [], lines: [] };
    ws.eachRow((row, n) => pushRow(t, row.values as ExcelJS.CellValue[], n));
    return { name: ws.name.trim(), headers: t.headers, rows: t.rows };
  });
}
