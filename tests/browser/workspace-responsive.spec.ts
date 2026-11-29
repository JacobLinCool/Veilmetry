import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

type Point = { x: number; y: number };

async function imageFile(page: Page, name: string, color: string) {
  const png = await page.evaluate((color) => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 180;
    const drawing = canvas.getContext('2d')!;
    drawing.fillStyle = color;
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color);
  return { name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
}

async function rectangle(element: Locator) {
  await element.scrollIntoViewIfNeeded();
  const rect = await element.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

function point(rect: Point & { width: number; height: number }, xRatio: number, yRatio: number): Point {
  return { x: Math.round(rect.x + rect.width * xRatio), y: Math.round(rect.y + rect.height * yRatio) };
}

async function drag(page: Page, context: BrowserContext, from: Point, to: Point, touch: boolean) {
  if (!touch) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    return;
  }

  const input = await context.newCDPSession(page);
  try {
    await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
    await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await input.detach();
  }
}

async function canvasPixel(canvas: Locator, x: number, y: number) {
  return canvas.evaluate((surface: HTMLCanvasElement, [x, y]) =>
    Array.from(surface.getContext('2d')!.getImageData(x, y, 1, 1).data), [x, y]);
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth)).toBeLessThanOrEqual(1);
}

const layouts = [
  { name: 'desktop', width: 1440, height: 900, touch: false },
  { name: 'tablet', width: 768, height: 1024, touch: true },
  { name: 'mobile', width: 390, height: 844, touch: true },
];

for (const layout of layouts) {
  test.describe(`${layout.name} ${layout.width}×${layout.height}`, () => {
    test.use({ viewport: { width: layout.width, height: layout.height }, isMobile: layout.touch, hasTouch: layout.touch });

    test('imports and navigates images, edits with pointers, and previews while preserving local masks', async ({ page, context }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/zh-hant/');
      await expect(page.getByTestId('workspace-empty')).toBeVisible();
      await expect(page.getByTestId('text-input')).toHaveCount(0);
      await expect(page.getByTestId('view-preview')).toHaveCount(0);
      await page.getByTestId('start-text').click();
      await expect(page.getByTestId('text-input')).toBeFocused();
      await expect(page.getByTestId('view-preview')).toHaveCount(0);

      const rail = page.getByTestId('rail-toggle');
      const expectedStart = layout.touch ? 'false' : 'true';
      await expect(rail).toHaveAttribute('aria-expanded', expectedStart);
      await rail.click();
      await expect(rail).toHaveAttribute('aria-expanded', layout.touch ? 'true' : 'false');
      if (layout.touch) await expect(page.getByRole('button', { name: '關閉工作區' })).toBeFocused();
      else await rail.click();

      const first = await imageFile(page, 'work-photo-a.png', '#db6143');
      const second = await imageFile(page, 'work-photo-b.png', '#366547');
      const chooserPromise = page.waitForEvent('filechooser');
      await page.getByTestId('mode-image').click();
      const chooser = await chooserPromise;
      expect(chooser.isMultiple()).toBe(true);
      await chooser.setFiles([first, second]);
      await expect(page.getByRole('heading', { level: 1, name: first.name })).toBeVisible();
      const editTitle = page.getByRole('heading', { name: '編輯遮蔽' });
      const previewTitle = page.getByRole('heading', { name: '輸出預覽' });
      await expect(editTitle).toBeVisible();

      const itemMenu = page.getByTestId('source-menu');
      const saveItem = page.getByTestId('toggle-source-save');
      await expect(saveItem).toBeHidden();
      await itemMenu.click();
      await expect(saveItem).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(saveItem).toBeHidden();
      await expect(itemMenu).toBeFocused();

      const draw = page.getByTestId('image-tool-draw');
      await expect(draw).toHaveAttribute('aria-pressed', 'true');
      const imageEditor = page.getByRole('region', { name: '影像編輯區' });
      await expect(imageEditor).toHaveAccessibleDescription('在影像上拖出遮蔽框。');
      const surface = page.getByTestId('source-image-surface');
      const image = await rectangle(surface);
      await drag(page, context, point(image, 0.20, 0.23), point(image, 0.49, 0.56), layout.touch);
      const region = page.getByTestId('image-region');
      await expect(region).toHaveCount(1);
      await expect(region).toHaveAttribute('aria-pressed', 'true');
      await expect(region).toHaveAttribute('data-mask-state', 'masked');
      await expect(imageEditor).toHaveAccessibleDescription('點選遮蔽框，拖曳移動或調整角點。');
      const initialWidth = Number(await region.getAttribute('data-width'));
      const initialX = Number(await region.getAttribute('data-x'));
      expect(initialX).toBeGreaterThanOrEqual(58);
      expect(initialWidth).toBeGreaterThan(84);

      const regionRect = await rectangle(region);
      const center = point(regionRect, 0.5, 0.5);
      await drag(page, context, center, { x: center.x + 14, y: center.y + 5 }, layout.touch);
      await expect.poll(async () => Number(await region.getAttribute('data-x'))).toBeGreaterThan(initialX);

      const resizeCorner = page.getByTestId('image-box-handle').and(page.locator('[data-corner="se"]'));
      const resizeStart = point(await rectangle(resizeCorner), 0.5, 0.5);
      await drag(page, context, resizeStart, { x: resizeStart.x + 20, y: resizeStart.y + 12 }, layout.touch);
      await expect.poll(async () => Number(await region.getAttribute('data-width'))).toBeGreaterThan(initialWidth);
      const maskX = Number(await region.getAttribute('data-x'));
      const maskY = Number(await region.getAttribute('data-y'));

      await page.getByTestId('image-zoom-in').click();
      await expect(page.getByTestId('image-zoom-level')).toHaveText('125%');
      const pan = page.getByTestId('image-tool-pan');
      await pan.click();
      await expect(pan).toHaveAttribute('aria-pressed', 'true');
      await expect(imageEditor).toHaveAccessibleDescription('拖曳以平移影像。');
      const panCenter = point(await rectangle(page.getByTestId('image-viewport')), 0.5, 0.5);
      const beforePan = (await surface.boundingBox())!.x;
      await drag(page, context, panCenter, { x: panCenter.x + 23, y: panCenter.y - 10 }, layout.touch);
      await expect.poll(async () => (await surface.boundingBox())!.x).toBeGreaterThan(beforePan + 12);

      const inspector = page.getByRole('complementary', { name: '敏感區域' });
      const openInspector = page.getByTestId('open-inspector');
      if (layout.touch) {
        await openInspector.click();
        await expect(page.locator('main.editor-workspace')).toHaveAttribute('inert', '');
        await expect(page.getByTestId('close-inspector')).toBeFocused();
      }
      await expect(inspector.getByTestId('override-row')).toBeVisible();
      await expect(inspector.getByTestId('policy-identity')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      if (layout.touch) {
        await page.getByTestId('close-inspector').click();
        await expect(page.locator('main.editor-workspace')).not.toHaveAttribute('inert', '');
        await expect(openInspector).toBeFocused();
      }

      const openSettings = page.getByTestId('open-settings');
      const settings = page.getByRole('dialog', { name: '應用程式設定' });
      await openSettings.click();
      await expect(settings.getByTestId('close-settings')).toBeFocused();
      const modelSettings = settings.getByTestId('model-settings');
      const modelSummary = modelSettings.locator(':scope > summary');
      await expect(modelSettings.getByTestId('model-state')).toBeHidden();
      await modelSummary.click();
      await expect(modelSettings.getByTestId('model-state')).toBeVisible();
      await modelSummary.click();
      await settings.getByTestId('ai-levels').locator(':scope > summary').click();
      const identity = settings.getByTestId('policy-identity');
      const location = settings.getByTestId('policy-location');
      const previousLocation = await location.inputValue();
      await expect(identity).toBeVisible();
      await identity.press('Home');
      await expect(identity).toHaveValue('0');
      await expect(location).toHaveValue(previousLocation);
      await expectNoHorizontalOverflow(page);
      await page.keyboard.press('Escape');
      await expect(settings).toBeHidden();
      await expect(openSettings).toBeFocused();

      await page.getByTestId('view-preview').click();
      await expect(previewTitle).toBeFocused();
      await expect(page.getByTestId('view-preview')).toHaveCount(0);
      await expect(page.getByTestId('manual-protect')).toHaveCount(0);
      const preview = page.getByTestId('preview-image');
      await expect(preview).toBeVisible();
      await expect.poll(() => canvasPixel(preview, maskX + 1, maskY + 1)).toEqual([0, 0, 0, 255]);
      await expect.poll(() => canvasPixel(preview, 0, 0)).toEqual([219, 97, 67, 255]);
      await expect(page.getByTestId('export')).toBeEnabled();
      await page.getByTestId('view-edit').click();
      await expect(editTitle).toBeFocused();
      await expect(region).toHaveAttribute('data-mask-state', 'masked');

      if (layout.touch) await rail.click();
      const images = page.getByTestId('workspace-item').and(page.locator('[data-kind="image"]'));
      await expect(images).toHaveCount(2);
      await images.getByText(second.name, { exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: second.name })).toBeVisible();
      await expect(page.getByTestId('image-region')).toHaveCount(0);
      await page.getByTestId('view-preview').click();
      await expect.poll(() => canvasPixel(preview, 0, 0)).toEqual([54, 101, 71, 255]);

      if (layout.touch) await rail.click();
      await images.getByText(first.name, { exact: true }).click();
      await expect(region).toHaveAttribute('data-x', String(maskX));
      await expectNoHorizontalOverflow(page);
      expect(errors).toEqual([]);
    });
  });
}

test('accepts image drops and images from the Chromium clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/zh-hant/');
  await expect(page.getByTestId('start-text')).toBeEnabled();

  const dropped = await imageFile(page, 'dropped.png', '#34495e');
  await page.getByRole('main', { name: '內容編輯區' }).drop({ files: dropped });
  await expect(page.getByRole('heading', { level: 1, name: dropped.name })).toBeVisible();

  await page.bringToFront();
  await page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'image/png' });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }, dropped.buffer.toString('base64'));
  await page.getByTestId('paste-images').click();
  await expect(page.getByRole('heading', { level: 1, name: '剪貼簿圖片 1.png' })).toBeVisible();
  await expect(page.getByTestId('workspace-item').and(page.locator('[data-kind="image"]'))).toHaveCount(2);
});
