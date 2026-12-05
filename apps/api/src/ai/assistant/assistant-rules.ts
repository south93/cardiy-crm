/**
 * Luật thuần cho Hỏi AI: kiểm Base URL (chặn mạng nội bộ), header thêm, hạn mức theo vai trò,
 * và chuẩn hoá kết quả đọc ảnh phiếu kiểm tra xe về dữ liệu phiếu kiểm tra (InspectionData).
 */
import { isIP } from 'node:net';
import { SAFETY_ITEMS, searchKey, type InspectionData, type InspectionLevel, type TyrePosition } from '@cardiy/shared';

/** Ngày theo giờ Việt Nam (YYYY-MM-DD) */
export const vnDay = (now = new Date()) => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

// ---------------- Base URL ----------------

function ipv4Private(ip: string): boolean {
  const [a = 0, b = 0] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
}

export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return ipv4Private(ip);
  if (v === 6) {
    const s = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return ipv4Private(mapped[1]!);
    return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb');
  }
  return false;
}

/**
 * Base URL hợp lệ: http(s), không kèm user:pass. Khi không cho phép mạng nội bộ: bắt buộc https và
 * tên miền không được trỏ về địa chỉ nội bộ (localhost, 10.x, 192.168.x, 169.254.x …).
 */
export async function checkBaseUrl(raw: string, allowPrivate: boolean, lookup: (host: string) => Promise<string[]>): Promise<string> {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('Base URL không hợp lệ (VD: https://api.openai.com/v1)');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Base URL phải bắt đầu bằng https://');
  if (u.username || u.password) throw new Error('Không ghi tài khoản / mật khẩu trong Base URL, hãy dùng ô API key hoặc header');
  if (allowPrivate) return u.toString().replace(/\/+$/, '');
  if (u.protocol !== 'https:') throw new Error('Base URL phải dùng https://');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Không dùng được địa chỉ nội bộ làm Base URL');
  const ips = isIP(host) ? [host] : await lookup(host).catch(() => {
    throw new Error(`Không tìm thấy tên miền ${host}`);
  });
  if (!ips.length || ips.some(isPrivateIp)) throw new Error('Không dùng được địa chỉ nội bộ làm Base URL');
  return u.toString().replace(/\/+$/, '');
}

// ---------------- Header thêm ----------------

const RESERVED_HEADERS = ['host', 'content-length', 'content-type', 'connection', 'transfer-encoding', 'cookie'];

/** Header thêm: tối đa 10 cái, tên đúng chuẩn HTTP, giá trị không xuống dòng */
export function checkHeaders(list: { name: string; value: string }[]): Record<string, string> {
  if (list.length > 10) throw new Error('Tối đa 10 header thêm');
  const out: Record<string, string> = {};
  for (const h of list) {
    const name = h.name.trim();
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name)) throw new Error(`Tên header "${name.slice(0, 40)}" không hợp lệ`);
    if (RESERVED_HEADERS.includes(name.toLowerCase())) throw new Error(`Không được đặt header ${name}`);
    if (/[\r\n\0]/.test(h.value) || h.value.length > 2000) throw new Error(`Giá trị header ${name} không hợp lệ`);
    out[name] = h.value.trim();
  }
  return out;
}

// ---------------- Hạn mức ----------------

/** Số câu hỏi / ngày của một nhân viên: lấy mức cao nhất trong các vai trò có đặt riêng, không có thì dùng mức mặc định */
export function userLimitOf(roleCodes: string[], roleLimits: Record<string, unknown>, defaultLimit: number): number {
  const set = roleCodes.map((c) => roleLimits[c]).filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0);
  return set.length ? Math.max(...set) : defaultLimit;
}

export function cleanRoleLimits(raw: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(k)) continue;
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (Number.isInteger(n) && n >= 0 && n <= 100_000) out[k] = n;
  }
  return out;
}

// ---------------- Đọc ảnh phiếu kiểm tra ----------------

export interface OcrTyre {
  size?: string | null;
  brand?: string | null;
  tread?: number | null;
  pressure?: number | null;
  dot?: string | null;
}

export interface OcrLine {
  group: string | null;
  description: string;
  quantity: number | null;
  unitPrice: number | null;
  amount: number | null;
}

export interface OcrResult {
  docType: string;
  customerName: string | null;
  phone: string | null;
  plate: string | null;
  vehicleModel: string | null;
  odometerKm: number | null;
  receivedDate: string | null;
  tyres: Partial<Record<TyrePosition, OcrTyre>>;
  spare: OcrTyre | null;
  safety: { item: string; level: InspectionLevel | null; note: string | null }[];
  note: string | null;
  lines: OcrLine[];
  total: number | null;
  /** Số tiền trên phiếu viết tắt theo nghìn đồng (520 = 520.000đ) đã được nhân 1.000 */
  moneyInThousands: boolean;
  text: string;
}

export const OCR_SYSTEM_PROMPT = `Bạn là trợ lý nhập liệu của garage ô tô tại Việt Nam. Đọc ảnh phiếu (thường là phiếu kiểm tra xe / phiếu dịch vụ viết tay) và trả về DUY NHẤT một đối tượng JSON, không kèm giải thích, theo mẫu:
{
 "docType": "phieu_kiem_tra" | "phieu_dich_vu" | "hoa_don" | "khac",
 "customerName": string|null, "phone": string|null,
 "plate": string|null, "vehicleModel": string|null, "odometerKm": number|null, "receivedDate": string|null,
 "tyres": { "FL": {"size","brand","tread","pressure","dot"}, "FR": {...}, "RL": {...}, "RR": {...} },
 "spare": {"size","brand","tread","pressure","dot"}|null,
 "safety": [ {"item": "tên hạng mục như trên phiếu", "level": "TOT"|"CHU_Y"|"THAY_THE"|null, "note": string|null} ],
 "note": string|null,
 "lines": [ {"group": "hạng mục in sẵn (VD Phanh, Dầu động cơ)"|null, "description": "nội dung viết tay", "quantity": number|null, "unitPrice": number|null, "amount": number|null} ],
 "total": number|null,
 "text": "toàn bộ chữ đọc được trên phiếu, mỗi dòng một ý"
}
Quy ước: FL = trước trái, FR = trước phải, RL = sau trái, RR = sau phải (sơ đồ xe nhìn từ trên, đầu xe hướng lên). tread = độ sâu gai (mm), pressure = áp suất (kg/cm² hoặc bar), dot = 4 số tuần/năm sản xuất lốp (VD 1926). Ô tick cột TỐT/LƯU Ý/THAY tương ứng TOT/CHU_Y/THAY_THE; không tick thì null. Ghi số đúng như viết trên phiếu (không tự nhân nghìn). Chữ không đọc được thì để null, không bịa.`;

const toNum = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const s = v.replace(/\s/g, '').replace(',', '.');
    const n = Number(/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);
    return Number.isFinite(n) && s !== '' ? n : null;
  }
  return null;
};
const toStr = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : null);
const LEVELS: InspectionLevel[] = ['TOT', 'CHU_Y', 'THAY_THE'];

/** Lấy đối tượng JSON đầu tiên trong câu trả lời (model hay bọc trong ```json … ```) */
export function extractJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1)) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function tyreOf(v: unknown): OcrTyre | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const t: OcrTyre = { size: toStr(o.size, 40), brand: toStr(o.brand, 40), tread: toNum(o.tread), pressure: toNum(o.pressure), dot: toStr(o.dot, 10) };
  if (t.tread !== null && t.tread !== undefined && (t.tread < 0 || t.tread > 30)) t.tread = null;
  if (t.pressure !== null && t.pressure !== undefined && (t.pressure < 0 || t.pressure > 10)) t.pressure = null;
  return Object.values(t).some((x) => x !== null && x !== undefined) ? t : null;
}

export function normalizeOcr(j: Record<string, unknown>): OcrResult {
  const tyresRaw = (j.tyres && typeof j.tyres === 'object' ? j.tyres : {}) as Record<string, unknown>;
  const tyres: Partial<Record<TyrePosition, OcrTyre>> = {};
  for (const k of ['FL', 'FR', 'RL', 'RR'] as const) {
    const t = tyreOf(tyresRaw[k]);
    if (t) tyres[k] = t;
  }
  const safety = (Array.isArray(j.safety) ? j.safety : [])
    .slice(0, 40)
    .map((s) => s as Record<string, unknown>)
    .map((s) => ({ item: toStr(s.item, 60) ?? '', level: LEVELS.includes(s.level as InspectionLevel) ? (s.level as InspectionLevel) : null, note: toStr(s.note, 120) }))
    .filter((s) => s.item);
  let lines: OcrLine[] = (Array.isArray(j.lines) ? j.lines : [])
    .slice(0, 50)
    .map((l) => l as Record<string, unknown>)
    .map((l) => ({ group: toStr(l.group, 60), description: toStr(l.description, 200) ?? '', quantity: toNum(l.quantity), unitPrice: toNum(l.unitPrice), amount: toNum(l.amount) }))
    .filter((l) => l.description || l.group);
  let total = toNum(j.total);
  // Phiếu viết tay hay ghi giá theo nghìn đồng ("1 x 520" = 520.000đ): mọi số tiền đều nhỏ hơn 100.000 thì nhân 1.000
  const money = [...lines.flatMap((l) => [l.unitPrice, l.amount]), total].filter((v): v is number => v !== null && v > 0);
  const thousands = money.length > 0 && money.every((v) => v < 100_000);
  if (thousands) {
    const k = (v: number | null) => (v === null ? null : Math.round(v * 1000));
    lines = lines.map((l) => ({ ...l, unitPrice: k(l.unitPrice), amount: k(l.amount) }));
    total = k(total);
  }
  const km = toNum(j.odometerKm);
  return {
    docType: toStr(j.docType, 30) ?? 'khac',
    customerName: toStr(j.customerName, 120),
    phone: toStr(j.phone, 30),
    plate: toStr(j.plate, 20),
    vehicleModel: toStr(j.vehicleModel, 60),
    odometerKm: km !== null && km >= 0 && km < 5_000_000 ? Math.round(km) : null,
    receivedDate: toStr(j.receivedDate, 30),
    tyres,
    spare: tyreOf(j.spare),
    safety,
    note: toStr(j.note, 1000),
    lines,
    total,
    moneyInThousands: thousands,
    text: toStr(j.text, 6000) ?? '',
  };
}

const SAFETY_ALIAS: Record<string, string> = { lop: 'Lốp xe', 'lop xe': 'Lốp xe', 'loc gio dieu hoa': 'Lọc gió điều hòa', 'loc gio may lanh': 'Lọc gió điều hòa', 'goc dat banh': 'Góc đặt bánh xe' };

/** Khớp tên hạng mục trên phiếu giấy với hạng mục an toàn của hệ thống */
export function matchSafetyItem(label: string): string | null {
  const k = searchKey(label).replace(/\s+/g, ' ').trim();
  if (!k) return null;
  if (SAFETY_ALIAS[k]) return SAFETY_ALIAS[k]!;
  const exact = SAFETY_ITEMS.find((s) => searchKey(s) === k);
  if (exact) return exact;
  const starts = SAFETY_ITEMS.filter((s) => searchKey(s).startsWith(k) || k.startsWith(searchKey(s)));
  return starts.length === 1 ? starts[0]! : null;
}

/** Dữ liệu điền sẵn vào phiếu kiểm tra (người dùng xem lại rồi mới bấm lưu) */
export function ocrToInspection(r: OcrResult): InspectionData {
  const tyres: InspectionData['tyres'] = {};
  for (const [pos, t] of Object.entries(r.tyres) as [TyrePosition, OcrTyre][]) {
    const brand = [t.size, t.brand, t.dot ? `DOT ${t.dot}` : null].filter(Boolean).join(' ').slice(0, 60) || null;
    tyres[pos] = { brand, tread: t.tread ?? null, pressure: t.pressure ?? null };
  }
  const safety: Record<string, InspectionLevel> = {};
  const notes: string[] = [];
  for (const s of r.safety) {
    const key = matchSafetyItem(s.item);
    if (key && s.level) safety[key] = s.level;
    if (s.note) notes.push(`${key ?? s.item}: ${s.note}`);
  }
  const recommendation = [r.note, notes.length ? notes.join('; ') : null].filter(Boolean).join('\n').slice(0, 1000) || null;
  const suggestions =
    r.lines
      .map((l) => [l.group, l.description, l.quantity ? `SL ${l.quantity}` : null, l.unitPrice ? `${l.unitPrice.toLocaleString('vi-VN')}đ` : null].filter(Boolean).join(' · '))
      .join('\n')
      .slice(0, 1000) || null;
  return {
    ...(Object.keys(tyres).length ? { tyres } : {}),
    ...(r.spare?.pressure ? { sparePressure: r.spare.pressure } : {}),
    ...(Object.keys(safety).length ? { safety } : {}),
    ...(recommendation ? { recommendation } : {}),
    ...(suggestions ? { suggestions } : {}),
  };
}
