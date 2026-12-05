import { originFromName } from './origin';

/**
 * Chuẩn hoá tên sản phẩm: viết hoa chữ đầu, còn lại viết thường — nhưng giữ nguyên những gì không nên hạ:
 * - từ có số (size lốp 185/65R15, mã 73T, 8PR, EP150, 5W-30…)
 * - từ viết tắt toàn phụ âm (TL, XM, BHSL, DV, BMW…)
 * - tên hãng (Michelin, Bridgestone, Toyota… và thương hiệu của sản phẩm): viết hoa chữ đầu
 * Chỉ hạ chữ những từ đang VIẾT HOA TOÀN BỘ; từ đã viết thường / hoa thường xen kẽ (iPhone, Energy) giữ nguyên.
 */
const BRANDS = [
  // Lốp
  'Michelin', 'Bridgestone', 'Maxxis', 'Kumho', 'Yokohama', 'Sailun', 'Continental', 'Goodyear', 'Dunlop', 'Hankook', 'Pirelli', 'Toyo',
  'Falken', 'Nexen', 'Firestone', 'Casumina', 'Advenza', 'Kenda', 'Linglong', 'Triangle', 'Westlake', 'Giti', 'Achilles', 'Accelera',
  // Dầu nhớt, phụ tùng, ắc quy
  'Castrol', 'Shell', 'Mobil', 'Total', 'Motul', 'Liqui', 'Moly', 'Valvoline', 'Petrolimex', 'Bosch', 'Denso', 'Varta', 'Amaron', 'Rocket',
  'Atlas', 'Delkor', 'Pinaco', 'Sakura', 'Mann', 'Brembo', 'Aisin', 'Kayaba', 'Monroe', 'Tokico', 'Philips', 'Osram', 'Michelin',
  // Hãng xe
  'Toyota', 'Hyundai', 'Kia', 'Mazda', 'Ford', 'Honda', 'Mitsubishi', 'VinFast', 'Nissan', 'Suzuki', 'Chevrolet', 'Isuzu', 'Peugeot',
  'Mercedes', 'Benz', 'Lexus', 'Audi', 'Volkswagen', 'Subaru', 'Porsche', 'Volvo', 'Jaguar', 'Land', 'Rover', 'Jeep', 'Lada',
];

const VOWELS = /[aeiouyàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i;
const lower = (s: string) => s.toLocaleLowerCase('vi');
const upper = (s: string) => s.toLocaleUpperCase('vi');
const cap = (s: string) => (s ? upper(s[0]!) + s.slice(1) : s);

export function normalizeProductName(name: string, brand?: string | null): string {
  const clean = (name ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return clean;
  const brands = new Map<string, string>();
  for (const b of BRANDS) brands.set(lower(b), b);
  if (brand?.trim()) for (const w of brand.trim().split(/\s+/)) if (/\p{L}/u.test(w) && !/\d/.test(w)) brands.set(lower(w), w === upper(w) && VOWELS.test(w) ? cap(lower(w)) : w);

  // Đuôi xuất xứ "... - THÁI LAN" → "... - Thái Lan"
  const origin = originFromName(clean);
  let head = clean;
  let tail = '';
  if (origin) {
    const k = clean.search(/\s[-–]\s*[^-–]+$/);
    head = clean.slice(0, k);
    tail = clean.slice(k).replace(/\p{L}+/gu, (w) => cap(lower(w)));
  }

  let afterBrand = false;
  const out = head.split(' ').map((tok) => {
    // Phần chữ của từ (bỏ dấu câu bao quanh: "(BEST", "SALE)", "XM2+,")
    const m = /^([^\p{L}\p{N}]*)([\p{L}\p{N}][\p{L}\p{N}'’.\-/+]*?)([^\p{L}\p{N}]*)$/u.exec(tok);
    const prevBrand = afterBrand;
    afterBrand = false;
    if (!m) return tok;
    const [, pre, core, post] = m as unknown as [string, string, string, string];
    if (/\d/.test(core)) return tok; // size / mã kỹ thuật
    const known = brands.get(lower(core));
    if (known) {
      afterBrand = true;
      return pre + known + post;
    }
    const letters = core.replace(/[^\p{L}]/gu, '');
    if (letters.length < 2 || letters !== upper(letters)) return tok; // đã viết thường / hoa thường xen kẽ
    if (!VOWELS.test(letters)) return tok; // viết tắt toàn phụ âm: TL, XM, BHSL
    // Từ ngay sau tên hãng thường là dòng xe / dòng sản phẩm: TOYOTA VIOS → Toyota Vios
    return pre + (prevBrand ? cap(lower(core)) : lower(core)) + post;
  });
  const joined = out.join(' ') + tail;
  // Viết hoa chữ cái đầu tiên của tên
  const i = joined.search(/\p{L}/u);
  return i < 0 ? joined : joined.slice(0, i) + upper(joined[i]!) + joined.slice(i + 1);
}
