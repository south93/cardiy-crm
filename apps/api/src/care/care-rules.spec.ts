import { addDays, applyOutcome, dueBefore, reminderDecision, vnToday, ymd } from './care-rules';

describe('Luật chăm sóc khách', () => {
  const today = new Date('2026-11-21T00:00:00Z');

  it('ngày hôm nay theo giờ Việt Nam', () => {
    expect(ymd(vnToday(new Date('2026-11-21T16:59:00Z')))).toBe('2026-11-21');
    expect(ymd(vnToday(new Date('2026-11-21T17:01:00Z')))).toBe('2026-11-22');
  });

  it('kết quả cuộc gọi', () => {
    expect(applyOutcome('DA_TU_VAN', 0, today, null, 3)).toEqual({ status: 'XONG', attempts: 1 });
    expect(applyOutcome('KHONG_NGHE', 0, today, null, 3)).toEqual({ status: 'GOI_LAI', dueDate: addDays(today, 1), attempts: 1 });
    expect(applyOutcome('KHONG_NGHE', 2, today, null, 3)).toEqual({ status: 'BO_QUA', attempts: 3 });
    expect(applyOutcome('GOI_LAI_SAU', 0, today, addDays(today, 5), 3)).toMatchObject({ status: 'GOI_LAI', dueDate: addDays(today, 5) });
    expect(() => applyOutcome('GOI_LAI_SAU', 0, today, today, 3)).toThrow('ngày gọi lại');
    expect(applyOutcome('SAI_SO', 0, today, null, 3).status).toBe('BO_QUA');
  });

  it('hạn gọi trước ngày hết hạn, không sớm hơn hôm nay', () => {
    expect(ymd(dueBefore(addDays(today, 45), 30, today))).toBe('2026-12-06');
    expect(ymd(dueBefore(addDays(today, 10), 30, today))).toBe('2026-11-21');
  });
});

describe('Nhắc lịch tự động: gửi lại tin lỗi có giới hạn', () => {
  const now = new Date('2026-11-29T10:00:00Z');
  const h = (x: number) => new Date(now.getTime() - x * 3_600_000);
  it('chưa gửi thì gửi; đã gửi (thật hoặc mô phỏng) thì không gửi lại', () => {
    expect(reminderDecision(undefined, now)).toBe('SEND');
    expect(reminderDecision({ status: 'SENT', attempts: 1, lastAttemptAt: h(100) }, now)).toBe('DONE');
    expect(reminderDecision({ status: 'SIMULATED', attempts: 1, lastAttemptAt: h(100) }, now)).toBe('DONE');
  });
  it('lỗi: chờ đủ 4 giờ mới thử lại, tối đa 3 lần', () => {
    expect(reminderDecision({ status: 'FAILED', attempts: 1, lastAttemptAt: h(1) }, now)).toBe('WAIT');
    expect(reminderDecision({ status: 'FAILED', attempts: 1, lastAttemptAt: h(4) }, now)).toBe('SEND');
    expect(reminderDecision({ status: 'SKIPPED', attempts: 2, lastAttemptAt: h(5) }, now)).toBe('SEND');
    expect(reminderDecision({ status: 'FAILED', attempts: 3, lastAttemptAt: h(48) }, now)).toBe('WAIT');
  });
});
