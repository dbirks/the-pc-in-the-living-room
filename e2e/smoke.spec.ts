import { expect, test } from '@playwright/test';

test('child home renders at /', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('child-home')).toBeVisible();
});

test('setup screen renders at /setup', async ({ page }) => {
  await page.goto('/setup');
  await expect(page.getByTestId('setup-screen')).toBeVisible();
});
