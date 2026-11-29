import { routeHost } from '@cardiy/shared';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Chia tên miền (khi đã cấu hình CRM_HOST): tên miền chính = sàn cho khách (trang chủ là /cho, /app, đăng ký đối tác),
 * crm.<tên miền> = CRM, cổng đối tác, quản trị sàn. Chưa cấu hình thì không làm gì.
 */
export function middleware(req: NextRequest) {
  const r = routeHost(
    { marketHost: process.env.MARKET_HOST ?? '', crmHost: process.env.CRM_HOST ?? '' },
    req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '',
    req.nextUrl.pathname,
    req.nextUrl.search,
  );
  if (r.action === 'redirect') return NextResponse.redirect(r.url, 308);
  if (r.action === 'rewrite') {
    const url = req.nextUrl.clone();
    url.pathname = r.path;
    return NextResponse.rewrite(url);
  }
  return NextResponse.next();
}

export const config = {
  // Bỏ qua API, file tĩnh, ảnh, robots / sitemap
  matcher: ['/((?!api/|_next/|.*\\.[a-zA-Z0-9]+$).*)'],
};
