import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const baseline = new URL('./fixtures/jpeg-baseline.jpg', import.meta.url);
const progressive = new URL('./fixtures/jpeg-progressive.jpg', import.meta.url);

async function importJpeg(page: Page, name: string, buffer: Buffer) {
  const picker = page.waitForEvent('filechooser');
  await page.getByTestId('start-image').click();
  await (await picker).setFiles({ name, mimeType: 'image/jpeg', buffer });
}

function rotateWithExif(jpeg: Buffer): Buffer {
  // JPEG APP1, then a little-endian EXIF IFD with Orientation=6 (90° clockwise).
  const orientation = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  return Buffer.concat([jpeg.subarray(0, 2), orientation, jpeg.subarray(2)]);
}

const cases = [
  { name: 'baseline', fixture: baseline, rotate: false, width: 24, height: 12 },
  { name: 'progressive', fixture: progressive, rotate: false, width: 24, height: 12 },
  { name: 'EXIF-rotated', fixture: baseline, rotate: true, width: 12, height: 24 },
];

for (const fixture of cases) {
  test(`imports the ${fixture.name} JPEG through the browser decoder`, async ({ page }) => {
    const jpeg = await readFile(fixture.fixture);
    await page.goto('/zh-hant/');
    await expect(page.getByTestId('workspace-empty')).toBeVisible();
    await importJpeg(page, `${fixture.name}.jpg`, fixture.rotate ? rotateWithExif(jpeg) : jpeg);

    const canvas = page.getByTestId('source-image-surface').locator('canvas');
    await expect(canvas).toBeVisible();
    await expect.poll(() => canvas.evaluate((image: HTMLCanvasElement, rotated) => {
      const rgba = image.getContext('2d')!;
      const leftOrTop = rgba.getImageData(rotated ? 6 : 4, rotated ? 4 : 6, 1, 1).data;
      const rightOrBottom = rgba.getImageData(rotated ? 6 : 19, rotated ? 19 : 6, 1, 1).data;
      return {
        width: image.width, height: image.height,
        red: leftOrTop[0] > leftOrTop[2], blue: rightOrBottom[2] > rightOrBottom[0],
      };
    }, fixture.rotate)).toEqual({ width: fixture.width, height: fixture.height, red: true, blue: true });
  });
}

test('shows an actionable JPEG decode error without offering an invalid preview', async ({ page }) => {
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await importJpeg(page, 'malformed.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const error = page.getByTestId('image-error');
  await expect(error).toHaveAttribute('role', 'alert');
  await expect(error).toContainText('瀏覽器無法解碼這張 JPEG');
  await expect(error).toContainText('重新匯出為 JPEG 或 PNG');
  await expect(page.getByTestId('preview-image')).toHaveCount(0);
});

test('a decodable JPEG above the pixel limit keeps the resolution error', async ({ page }) => {
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 4_000;
    canvas.height = 3_001;
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await importJpeg(page, 'over-resolution.jpg', Buffer.from(jpeg, 'base64'));
  await expect(page.getByTestId('image-error')).toContainText('圖片像素上限為 12,000,000');
});
