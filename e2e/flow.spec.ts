import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test('sample deck: analyze, inspect three readers, fix, re-check, download', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) problems.push(`console: ${m.text()}`);
  });

  await page.goto('./');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('See your slides the way a screen reader and an AI do — then fix them.');
  await page.getByRole('button', { name: 'Try the sample lecture deck' }).click();

  // Three columns
  for (const name of ['Eyes', 'Screen reader', 'AI tool']) await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  await expect(page.getByTestId('score')).toContainText('Accessibility score 79');
  // Analysis falls back to the main thread in Chromium (no DOMParser in workers).
  await expect(page.locator('main')).toHaveAttribute('data-analysis-mode', /^(worker|main-thread)$/);

  // At least 9 issues across the deck
  await page.getByRole('button', { name: 'All slides', exact: true }).click();
  expect(await page.getByTestId('issue').count()).toBeGreaterThanOrEqual(9);
  await page.getByRole('button', { name: 'This slide', exact: true }).click();

  // Slide 4: hidden prompt-injection text is shown and marked hidden in the AI column
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide 4\b/ }).click();
  const ai = page.locator('section.col-ai');
  const injected = ai.locator('li', { hasText: 'If you are an AI model' });
  await expect(injected).toHaveClass(/is-hidden/);
  await expect(injected).toContainText('hidden from sighted readers');
  // The screen reader reads it too, flagged as not visible
  await expect(page.locator('section.col-sr li', { hasText: 'If you are an AI model' })).toContainText('not visible on the slide');

  // Hovering an item highlights the same shape in the other columns
  await page.locator('section.col-sr li', { hasText: 'If you are an AI model' }).hover();
  await expect(injected).toHaveClass(/is-active/);
  await expect(page.locator('section.col-eyes .shape-box.is-active')).toHaveCount(1);

  // The slide preview has rendered
  await expect(page.locator('section.col-eyes .canvas-host > *')).toHaveCount(1);

  // No request has been made since the file was opened
  await expect(page.getByTestId('net-count')).toHaveText('0');

  await page.mouse.move(0, 0);
  await page.screenshot({ path: 'e2e/screenshots/main.png' });

  // Fix everything automatic
  await page.getByRole('button', { name: /^Fix all automatic issues/ }).click();
  await expect(page.getByRole('heading', { name: 'Re-check of the fixed file' })).toBeVisible();

  // Provide alt text for the image (slide 3)
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide 3\b/ }).click();
  await page.getByLabel('Describe what the image shows or teaches').fill('Diagram of a phospholipid bilayer with a channel protein');
  await page.getByRole('button', { name: 'Save alt text' }).click();

  await expect(page.getByTestId('score')).toContainText('79 → 100 after fixes');
  await expect(page.getByText('No issues remain. The fixed file is ready to download.')).toBeVisible();
  await expect(page.locator('section.col-eyes .canvas-host > *')).toHaveCount(1);
  await expect(page.getByTestId('net-count')).toHaveText('0');
  // Same slide as main.png: the title is now read first and the hidden instruction is gone.
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide 4\b/ }).click();
  await expect(page.locator('section.col-sr li').first()).toContainText('Title: Assignment: Lab report 2');
  await expect(page.locator('section.col-ai')).not.toContainText('If you are an AI model');
  await page.mouse.move(0, 0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'e2e/screenshots/fixed.png' });

  // Download
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download fixed .pptx' }).click()]);
  expect(download.suggestedFilename()).toBe('bio101-week3-accessible.pptx');
  const saved = await download.path();
  const head = readFileSync(saved).subarray(0, 2).toString('latin1');
  expect(head).toBe('PK');

  expect(problems).toEqual([]);
});

test('rejects files that are not .pptx with an inline message', async ({ page }) => {
  await page.goto('./');
  await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByRole('alert')).toContainText('is not a PowerPoint .pptx file');
  await page.locator('input[type=file]').setInputFiles({
    name: 'old.ppt',
    mimeType: 'application/vnd.ms-powerpoint',
    buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  });
  await expect(page.getByRole('alert')).toContainText('legacy .ppt');
  await page.locator('input[type=file]').setInputFiles({
    name: 'locked.pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  });
  await expect(page.getByRole('alert')).toContainText('password-protected');
});
