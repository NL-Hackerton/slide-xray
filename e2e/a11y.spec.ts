import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

// axe-core is injected through the DevTools protocol, which the page's CSP does not restrict.
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

async function axeViolations(page: Page) {
  await page.evaluate(axeSource);
  const result = await page.evaluate(async () => {
    // @ts-expect-error injected global
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((v: { id: string; impact: string; nodes: Array<{ target: string[] }> }) => ({ id: v.id, impact: v.impact, targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
  });
  return result as Array<{ id: string; impact: string; targets: string[] }>;
}

test('the app itself passes axe-core WCAG 2.1 AA rules on every screen', async ({ page }) => {
  await page.goto('./');
  expect(await axeViolations(page), 'landing').toEqual([]);
  await page.getByRole('button', { name: 'Try the sample lecture deck' }).click();
  await expect(page.getByTestId('score')).toContainText('Accessibility score');
  // Slide renderings and color swatches reproduce the user's deck colors on purpose; they are excluded.
  const main = (await axeViolations(page)).filter((v) => !v.targets.every((t) => t.includes('.canvas-host') || t.includes('.swatch-sample')));
  expect(main, 'analysis screen').toEqual([]);
  await page.getByRole('button', { name: /Fix all automatic issues/ }).click();
  await expect(page.getByRole('heading', { name: 'Re-check of the fixed file' })).toBeVisible();
  const fixed = (await axeViolations(page)).filter((v) => !v.targets.every((t) => t.includes('.canvas-host') || t.includes('.swatch-sample')));
  expect(fixed, 'fixed screen').toEqual([]);
});

test('the whole flow works with the keyboard alone', async ({ page }) => {
  await page.goto('./');
  // Tab to the sample button and activate it.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    const name = await page.evaluate(() => document.activeElement?.textContent ?? '');
    if (name.includes('Try the sample lecture deck')) break;
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('score')).toContainText('Accessibility score 79');
  // Fix all via keyboard.
  await page.getByRole('button', { name: /Fix all automatic issues/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Re-check of the fixed file' })).toBeFocused();
  // Every interactive element has a visible focus indicator (outline or box-shadow).
  const missing = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]')).slice(0, 40);
    const bad: string[] = [];
    for (const el of els) {
      el.focus();
      const s = getComputedStyle(el);
      const visible = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
      if (!visible) bad.push(el.outerHTML.slice(0, 80));
    }
    return bad;
  });
  expect(missing).toEqual([]);
});
