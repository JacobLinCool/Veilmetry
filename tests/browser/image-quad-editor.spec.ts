import { expect, test, type Page } from '@playwright/test';
import type { ImageQuad, ImageRegion } from '../../packages/privacy-core/src/contracts';

const tiltedRegion: ImageQuad = {
  kind: 'image-quad', points: [{ x: 160, y: 36 }, { x: 240, y: 90 }, { x: 165, y: 154 }, { x: 80, y: 95 }],
};

async function seedReviewedImage(page: Page, savedRegion: ImageRegion = tiltedRegion) {
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('start-image')).toBeEnabled();
  await page.evaluate(async (region) => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 200;
    const drawing = canvas.getContext('2d')!;
    drawing.fillStyle = '#db6143';
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not encode fixture')), 'image/png');
    });
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('veilmetry-workspace', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction('saved-items', 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        transaction.objectStore('saved-items').add({
          id: 'tilted-image', title: 'tilted.png', revision: 'fixture', kind: 'image', updatedAt: 1,
          file: new File([png], 'tilted.png', { type: 'image/png' }), analysis: { status: 'complete' },
          annotations: [{ id: 'tilted-text', minimumDisclosure: { identity: 1 }, region }], overrides: [],
        });
      });
    } finally { database.close(); }
  }, savedRegion);
  await page.reload();
}

test('tilted image regions preserve their outline when selected, moved, resized, and rendered', async ({ page }) => {
  await seedReviewedImage(page);
  const region = page.getByTestId('image-region');
  const surface = page.getByTestId('source-image-surface');
  await expect(region).toHaveAttribute('data-region-kind', 'image-quad');
  await expect(region).toHaveAttribute('data-points', JSON.stringify(tiltedRegion.points));
  await expect(region).toHaveAttribute('data-mask-state', 'masked');
  await expect(region).toHaveAccessibleName(/四角範圍.*輸出時遮蔽/);
  await expect(surface.locator('svg.mask-overlay > path')).toHaveCount(1);

  await expect.poll(async () => (await region.boundingBox())?.width ?? 0).toBeGreaterThan(40);
  const bounds = (await region.boundingBox())!;
  await page.mouse.click(bounds.x + 3, bounds.y + 3);
  await expect(region).toHaveAttribute('aria-pressed', 'false');
  await region.click();
  await expect(region).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('image-quad-handle')).toHaveCount(4);

  await region.press('ArrowRight');
  const translated = tiltedRegion.points.map(({ x, y }) => ({ x: x + 1, y }));
  await expect(region).toHaveAttribute('data-points', JSON.stringify(translated));

  const corner = page.getByTestId('image-quad-handle').and(page.locator('[data-vertex="0"]'));
  await corner.scrollIntoViewIfNeeded();
  const grip = (await corner.boundingBox())!;
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 15, y + 8, { steps: 6 });
  await page.mouse.up();
  const points: ImageQuad['points'] = JSON.parse((await region.getAttribute('data-points'))!);
  expect(points[0].x).toBeGreaterThan(translated[0].x);
  expect(points[0].y).toBeGreaterThan(translated[0].y);
  expect(points.slice(1)).toEqual(translated.slice(1));
  await expect(region).toHaveAttribute('data-region-kind', 'image-quad');

  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await expect(region).toHaveAttribute('data-points', JSON.stringify(points));
  await page.getByTestId('view-preview').click();
  const preview = page.getByTestId('preview-image');
  await expect.poll(() => preview.evaluate((canvas: HTMLCanvasElement) => {
    const drawing = canvas.getContext('2d')!;
    return [[160, 95], [100, 60]].map(([x, y]) => Array.from(drawing.getImageData(x, y, 1, 1).data));
  })).toEqual([[0, 0, 0, 255], [219, 97, 67, 255]]);
  await expect(page.getByTestId('export')).toBeEnabled();
});


test('opens a saved image with a legacy pixel rectangle and preserves its half-open output', async ({ page }) => {
  await seedReviewedImage(page, { kind: 'image', x: 24, y: 20, width: 40, height: 15 });
  await expect(page.getByTestId('workspace-state')).toHaveAttribute('data-status', 'saved');
  const region = page.getByTestId('image-region');
  await expect(region).toHaveAttribute('data-region-kind', 'image');
  await expect(region).toHaveAttribute('data-x', '24');
  await expect(region).toHaveAttribute('data-width', '40');
  await page.getByTestId('view-preview').click();
  const preview = page.getByTestId('preview-image');
  await expect.poll(() => preview.evaluate((canvas: HTMLCanvasElement) => {
    const drawing = canvas.getContext('2d')!;
    return [[24, 20], [63, 34], [64, 34]].map(([x, y]) => Array.from(drawing.getImageData(x, y, 1, 1).data));
  })).toEqual([[0, 0, 0, 255], [0, 0, 0, 255], [219, 97, 67, 255]]);
});
