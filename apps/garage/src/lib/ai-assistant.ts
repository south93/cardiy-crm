import type { InspectionData, InspectionLevel, TyrePosition } from '@cardiy/shared';
import { api } from './api';
import { convertImageToWebp } from './image-webp';

export type WireApi = 'chat_completions' | 'responses' | 'anthropic';

export const WIRE_API_OPTIONS: { value: WireApi; label: string; hint: string }[] = [
  { value: 'chat_completions', label: 'OpenAI Chat Completions (phổ biến nhất)', hint: 'OpenAI, DeepSeek, Gemini (OpenAI-compatible), OpenRouter, Groq, cổng trung gian… Base URL thường kết thúc bằng /v1' },
  { value: 'responses', label: 'OpenAI Responses', hint: 'Cổng ghi "wire_api = responses". Base URL thường kết thúc bằng /v1' },
  { value: 'anthropic', label: 'Anthropic Messages (Claude)', hint: 'https://api.anthropic.com/v1 hoặc cổng hỗ trợ chuẩn Anthropic' },
];

export interface AiStatus {
  enabled: boolean;
  model: string | null;
  canChat: boolean;
  canOcr: boolean;
  canManage: boolean;
  scopes: { code: 'product' | 'data' | 'business'; label: string }[];
  usedToday: number;
  limitToday: number;
  garageUsed: number;
  garageLimit: number;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed: string[];
  imageCount: number;
  error: boolean;
  createdAt: string;
}

export interface AiThreadSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface AiConfigView {
  config: {
    enabled: boolean;
    wireApi: WireApi;
    baseUrl: string;
    model: string;
    visionModel: string | null;
    hasApiKey: boolean;
    apiKeyHint: string | null;
    headerNames: string[];
    maxOutputTokens: number;
    dailyLimit: number;
    userDailyLimit: number;
    roleLimits: Record<string, number>;
    updatedAt: string;
  } | null;
  roles: { code: string; name: string }[];
  usage: {
    days: { day: string; requests: number; inputTokens: number; outputTokens: number }[];
    today: { name: string; requests: number; inputTokens: number; outputTokens: number }[];
  };
  allowPrivateUrl: boolean;
}

export interface OcrTyre {
  size?: string | null;
  brand?: string | null;
  tread?: number | null;
  pressure?: number | null;
  dot?: string | null;
}

export interface OcrResponse {
  result: {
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
    lines: { group: string | null; description: string; quantity: number | null; unitPrice: number | null; amount: number | null }[];
    total: number | null;
    moneyInThousands: boolean;
    text: string;
  } | null;
  rawText: string | null;
  inspection: InspectionData | null;
  productMatches: { text: string; matches: { code: string; name: string; salePrice: number; totalStock: number | null }[] }[];
  vehicle: { plate: string; make: string | null; model: string | null; openOrders: { id: string; code: string; status: string }[] } | null;
}

/** Thu nhỏ ảnh (cạnh dài 2000px) trước khi gửi: nhanh hơn, tốn ít token hơn, chữ viết tay vẫn đọc rõ */
export async function shrinkImage(file: File): Promise<File> {
  try {
    return await convertImageToWebp(file, { maxDimension: 2000, quality: 0.85 });
  } catch {
    return file;
  }
}

export async function ocrImage(file: File): Promise<OcrResponse> {
  const form = new FormData();
  form.append('image', await shrinkImage(file));
  return api<OcrResponse>('/ai-assistant/ocr', { form });
}

/** Ghép kết quả đọc ảnh vào phiếu đang có: ô nào ảnh đọc được thì điền, ô ảnh không có giữ nguyên */
export function mergeInspection(cur: InspectionData, add: InspectionData): { data: InspectionData; filled: number } {
  let filled = 0;
  const tyres = { ...(cur.tyres ?? {}) };
  for (const [pos, t] of Object.entries(add.tyres ?? {}) as [TyrePosition, NonNullable<InspectionData['tyres']>[TyrePosition]][]) {
    const patch = Object.fromEntries(Object.entries(t ?? {}).filter(([, v]) => v !== null && v !== undefined && v !== ''));
    filled += Object.keys(patch).length;
    tyres[pos] = { ...(tyres[pos] ?? {}), ...patch };
  }
  const safety = { ...(cur.safety ?? {}), ...(add.safety ?? {}) };
  filled += Object.keys(add.safety ?? {}).length;
  const join = (a?: string | null, b?: string | null) => {
    if (!b) return a ?? null;
    filled++;
    if (!a) return b;
    return a.includes(b) ? a : `${a}\n${b}`.slice(0, 1000);
  };
  const data: InspectionData = {
    ...cur,
    ...(Object.keys(tyres).length ? { tyres } : {}),
    ...(Object.keys(safety).length ? { safety } : {}),
    ...(add.sparePressure ? { sparePressure: add.sparePressure } : {}),
    recommendation: join(cur.recommendation, add.recommendation),
    suggestions: join(cur.suggestions, add.suggestions),
  };
  if (add.sparePressure) filled++;
  return { data, filled };
}

const HANDOFF_KEY = 'cardiy.ocr-inspection.v1';

/** Chuyển kết quả đọc ảnh từ trang Hỏi AI sang phiếu kiểm tra của đơn (trong cùng tab trình duyệt) */
export function saveOcrHandoff(orderId: string, data: InspectionData) {
  try {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ orderId, data, at: Date.now() }));
  } catch {
    /* trình duyệt chặn lưu tạm: bỏ qua */
  }
}

export function peekOcrHandoff(orderId: string): InspectionData | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { orderId: string; data: InspectionData; at: number };
    return v.orderId === orderId && Date.now() - v.at < 2 * 3_600_000 ? v.data : null;
  } catch {
    return null;
  }
}

export function clearOcrHandoff() {
  try {
    sessionStorage.removeItem(HANDOFF_KEY);
  } catch {
    /* bỏ qua */
  }
}
