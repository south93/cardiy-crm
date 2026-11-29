import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bareHost, routeHost } from './host-routing';

const cfg = { marketHost: 'philonggroup.com', crmHost: 'crm.philonggroup.com' };

test('chưa cấu hình tên miền CRM: không điều hướng gì (chạy chung một tên miền như trước)', () => {
  assert.deepEqual(routeHost({ marketHost: 'philonggroup.com', crmHost: '' }, 'philonggroup.com', '/dang-nhap'), { action: 'next' });
  assert.deepEqual(routeHost({ marketHost: 'localhost', crmHost: '' }, 'localhost:3000', '/'), { action: 'next' });
});

test('tên miền chính: trang chủ là sàn; trang khách đi tiếp; trang CRM chuyển sang crm.', () => {
  assert.deepEqual(routeHost(cfg, 'philonggroup.com', '/'), { action: 'rewrite', path: '/cho' });
  assert.deepEqual(routeHost(cfg, 'philonggroup.com', '/cho', '?q=lop'), { action: 'redirect', url: 'https://philonggroup.com/?q=lop' });
  for (const p of ['/cho/san-pham/abc', '/app', '/app/dang-nhap', '/app/dat-lich', '/dang-ky-doi-tac', '/dang-ky-doi-tac/ho-so']) {
    assert.deepEqual(routeHost(cfg, 'philonggroup.com', p), { action: 'next' }, p);
  }
  assert.deepEqual(routeHost(cfg, 'PhiLongGroup.com:443', '/dang-nhap', '?next=/don-hang'), { action: 'redirect', url: 'https://crm.philonggroup.com/dang-nhap?next=/don-hang' });
  assert.deepEqual(routeHost(cfg, 'philonggroup.com', '/don-hang/1'), { action: 'redirect', url: 'https://crm.philonggroup.com/don-hang/1' });
  // "/chova" không phải trang sàn
  assert.deepEqual(routeHost(cfg, 'philonggroup.com', '/chova'), { action: 'redirect', url: 'https://crm.philonggroup.com/chova' });
});

test('www chuyển về tên miền chính; crm. giữ CRM, trang khách chuyển về tên miền chính', () => {
  assert.deepEqual(routeHost(cfg, 'www.philonggroup.com', '/cho/dat', '?tin=1'), { action: 'redirect', url: 'https://philonggroup.com/cho/dat?tin=1' });
  assert.deepEqual(routeHost(cfg, 'crm.philonggroup.com', '/'), { action: 'next' });
  assert.deepEqual(routeHost(cfg, 'crm.philonggroup.com', '/dang-nhap'), { action: 'next' });
  assert.deepEqual(routeHost(cfg, 'crm.philonggroup.com', '/doi-tac'), { action: 'next' });
  assert.deepEqual(routeHost(cfg, 'crm.philonggroup.com', '/cho'), { action: 'redirect', url: 'https://philonggroup.com/' });
  assert.deepEqual(routeHost(cfg, 'crm.philonggroup.com', '/app/kich-hoat/abc'), { action: 'redirect', url: 'https://philonggroup.com/app/kich-hoat/abc' });
  // Tên miền khác (VD IP máy chủ, kiểm tra nội bộ): không đụng tới
  assert.deepEqual(routeHost(cfg, '127.0.0.1:3000', '/dang-nhap'), { action: 'next' });
});

test('tên miền ghi trong .env có "https://", dấu "/" cuối, ngoặc kép, chữ hoa vẫn nhận đúng', () => {
  for (const raw of ['https://philonggroup.com', 'https://philonggroup.com/', '"philonggroup.com"', ' PhiLongGroup.com ', 'philonggroup.com.', 'http://philonggroup.com:443/cho']) {
    assert.equal(bareHost(raw), 'philonggroup.com', raw);
  }
  const messy = { marketHost: 'https://philonggroup.com/', crmHost: 'https://crm.philonggroup.com' };
  assert.deepEqual(routeHost(messy, 'philonggroup.com', '/'), { action: 'rewrite', path: '/cho' });
  assert.deepEqual(routeHost(messy, 'philonggroup.com', '/dang-nhap'), { action: 'redirect', url: 'https://crm.philonggroup.com/dang-nhap' });
});
