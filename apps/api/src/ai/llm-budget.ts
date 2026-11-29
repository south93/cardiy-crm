import type { RedisService } from '../redis/redis.service';

/** Ngày theo giờ Việt Nam (YYYY-MM-DD) để đếm lượt gọi AI theo ngày */
const vnDay = (now = new Date()) => new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

/**
 * Giữ 1 lượt gọi AI bên ngoài trong ngày. Hết lượt (hoặc Redis lỗi) thì trả false để nơi gọi dùng bộ suy luận nội bộ,
 * tránh bị đẩy chi phí khi có người gửi tin liên tục từ nhiều IP.
 */
export async function reserveLlmCall(redis: RedisService, dailyLimit: number, now = new Date()): Promise<boolean> {
  if (dailyLimit <= 0) return false;
  try {
    const key = `ai:llm:day:${vnDay(now)}`;
    const used = await redis.client.incr(key);
    if (used === 1) await redis.client.expire(key, 2 * 86_400);
    return used <= dailyLimit;
  } catch {
    return false;
  }
}
