import { expect, test } from '@playwright/test';
import { loginUI, PHONES } from './helpers';

// Trên điện thoại, bảng hiện dạng thẻ: không bảng nào rộng hơn màn hình
const PAGES = ['/ban-hang', '/don-dang-xu-ly', '/don-hoan-thanh', '/danh-muc', '/bang-gia', '/ton-kho', '/khach-hang', '/xe', '/nha-cung-cap', '/han-giay-to', '/nhac-bao-duong', '/seri-bao-hanh', '/nhan-vien', '/thu-chi', '/bao-cao'];

test.describe('Bảng trên điện thoại', () => {
  test.skip(({ isMobile }) => !isMobile, 'bố cục riêng cho điện thoại');

  test('các bảng quản lý vừa khung màn hình, không phải kéo ngang', async ({ page }) => {
    test.setTimeout(90_000);
    await loginUI(page, PHONES.owner);
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.getByTestId('page-title')).toBeVisible();
      await page.locator('table').first().waitFor({ state: 'visible', timeout: 10_000 });
      const over = await page.evaluate(() => {
        const vw = window.innerWidth;
        return [...document.querySelectorAll('table')].filter((t) => (t as HTMLElement).offsetParent && t.getBoundingClientRect().right > vw + 1).map((t) => (t as HTMLElement).dataset.testid ?? 'table');
      });
      expect(over, path).toEqual([]);
    }
  });
});
