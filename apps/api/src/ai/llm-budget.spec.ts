import { reserveLlmCall } from './llm-budget';

/** Redis giả trong bộ nhớ: chỉ cần incr / expire */
const fakeRedis = () => {
  const m = new Map<string, number>();
  return { client: { incr: async (k: string) => (m.set(k, (m.get(k) ?? 0) + 1), m.get(k)!), expire: async () => 1 }, m } as never;
};

describe('Trần lượt gọi AI mỗi ngày', () => {
  it('cho gọi tới đúng trần trong ngày, sang ngày mới (giờ VN) đếm lại', async () => {
    const r = fakeRedis();
    const d1 = new Date('2026-11-29T10:00:00Z');
    expect(await reserveLlmCall(r, 2, d1)).toBe(true);
    expect(await reserveLlmCall(r, 2, d1)).toBe(true);
    expect(await reserveLlmCall(r, 2, d1)).toBe(false);
    // 17:30 UTC = 00:30 ngày hôm sau giờ VN
    expect(await reserveLlmCall(r, 2, new Date('2026-11-29T17:30:00Z'))).toBe(true);
  });
  it('trần 0 hoặc Redis lỗi thì không gọi AI ngoài', async () => {
    expect(await reserveLlmCall(fakeRedis(), 0)).toBe(false);
    const broken = { client: { incr: async () => Promise.reject(new Error('down')) } } as never;
    expect(await reserveLlmCall(broken, 10)).toBe(false);
  });
});
