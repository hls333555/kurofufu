import { expect } from '@playwright/test';
import { test } from './desktopFixture';

test('both settings menus keep the plain product name across language changes', async ({ desktop }) => {
  for (const path of ['/', '/menu.html']) {
    if (path !== '/') await desktop.goto(path);
    const title = desktop.locator('#menu-header');
    await expect(title).toHaveText('KuroFufu');
    for (const language of ['en-US', 'ja-JP', 'ko-KR', 'zh-TW', 'zh-CN']) {
      await desktop.evaluate(lang => window.desktopTest.patchSettings({ language: lang }), language);
      await expect(title).toHaveText('KuroFufu');
    }
  }
});
