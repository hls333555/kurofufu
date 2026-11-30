import { expect } from '@playwright/test';
import { emit, test } from './desktopFixture';

test('download progress updates the toast without reopening it after dismissal', async ({ desktop }) => {
  const toast = desktop.locator('#update-toast');
  const text = desktop.locator('#update-toast-text');
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloading', message: '正在连接 GitHub 下载 v1.3.0…', info: null,
  });
  await expect(toast).toBeVisible();

  await emit(desktop, 'kuro-update-status', {
    stage: 'download_progress', message: '30% · 34 KiB/s', info: null,
  });
  await expect(text).toHaveText('⏳ 30% · 34 KiB/s');

  await desktop.locator('#btn-toast-close').click();
  await emit(desktop, 'kuro-update-status', {
    stage: 'download_progress', message: '下载中断，正在续传…', info: null,
  });
  await expect(toast).toBeHidden();
});

test('a download handed to the browser clears the busy message', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloading', message: '正在下载…', info: null,
  });
  await emit(desktop, 'kuro-update-status', {
    stage: 'browser_download', message: '已在浏览器打开 v1.3.0 下载', info: null,
  });
  await expect(desktop.locator('#update-toast-text')).toHaveText('已在浏览器打开 v1.3.0 下载');
});

test('a downloaded Linux package is shown as ready for manual installation', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloading', message: '正在下载…', info: null,
  });
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloaded', message: '安装包已保存到下载目录的 KuroFufu 文件夹', info: null,
  });
  await expect(desktop.locator('#update-toast-text')).toHaveText('安装包已保存到下载目录的 KuroFufu 文件夹');
});
