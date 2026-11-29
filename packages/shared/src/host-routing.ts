/**
 * Chia tên miền: tên miền chính cho khách (sàn, app chủ xe, đăng ký đối tác), tên miền phụ cho CRM / cổng đối tác / quản trị sàn.
 * VD: philonggroup.com → sàn (trang chủ = /cho), crm.philonggroup.com → CRM.
 * Chưa cấu hình tên miền CRM thì mọi thứ chạy chung một tên miền như trước (không điều hướng).
 */
export interface HostConfig {
  /** Tên miền chính, VD philonggroup.com */
  marketHost: string;
  /** Tên miền CRM, VD crm.philonggroup.com; rỗng = dùng chung một tên miền */
  crmHost: string;
}

export type HostRoute = { action: 'next' } | { action: 'rewrite'; path: string } | { action: 'redirect'; url: string };

/** Đường dẫn dành cho khách: nằm ở tên miền chính */
export function isCustomerPath(pathname: string): boolean {
  return pathname === '/' || /^\/(cho|app|dang-ky-doi-tac)(\/|$)/.test(pathname);
}

/** Chuẩn hoá tên miền ghi trong .env / header: bỏ "https://", đường dẫn, cổng, dấu chấm cuối, ngoặc kép */
export const bareHost = (host: string) =>
  host
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
const bare = bareHost;

/** Quyết định cho một yêu cầu: đi tiếp, viết lại đường dẫn (trang chủ = sàn) hay chuyển sang tên miền kia */
export function routeHost(cfg: HostConfig, host: string, pathname: string, search = ''): HostRoute {
  const market = bare(cfg.marketHost);
  const crm = bare(cfg.crmHost);
  const h = bare(host);
  if (!crm || !market || crm === market) return { action: 'next' };
  if (h === `www.${market}`) return { action: 'redirect', url: `https://${market}${pathname}${search}` };
  if (h === crm) {
    // Trang của khách mở nhầm ở tên miền CRM → về tên miền chính (trang chủ CRM vẫn là "/")
    if (pathname !== '/' && isCustomerPath(pathname)) return { action: 'redirect', url: `https://${market}${pathname === '/cho' ? '/' : pathname}${search}` };
    return { action: 'next' };
  }
  if (h === market) {
    if (pathname === '/') return { action: 'rewrite', path: '/cho' };
    if (pathname === '/cho') return { action: 'redirect', url: `https://${market}/${search}` };
    if (isCustomerPath(pathname)) return { action: 'next' };
    // Trang CRM (đăng nhập quản trị, đơn hàng, cài đặt…) → tên miền CRM
    return { action: 'redirect', url: `https://${crm}${pathname}${search}` };
  }
  return { action: 'next' };
}
