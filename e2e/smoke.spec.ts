/**
 * e2e: the two routes render.
 *
 * The first-run half is the product's own promise: a computer with no parent
 * password must NOT land a child on an empty shelf — `/` sends the grown-up to
 * `/setup` (`src/App.tsx`), and the shelf only appears behind a password. The
 * original pair of assertions said "child home renders at /" on a throwaway
 * context, i.e. on a machine that has never been set up; it passed only when the
 * 5 s budget won the race against the redirect (measured: red in 5.0 s on a calm
 * box, green under load). Asserting the redirect *and* the shelf after a password
 * proves the same two screens and the rule between them.
 */
import { expect, test } from '@playwright/test';
import { BASE, setUpParentPassword } from './helpers';

test('a fresh computer redirects / to first-run setup', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('setup-screen'), 'the first visit asks for a grown-up').toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).pathname, '/ redirected').toBe('/setup');
  await expect(page.getByTestId('child-home'), 'no empty shelf for a child to find').toHaveCount(0);
});

test('setup screen renders at /setup', async ({ page }) => {
  await page.goto('/setup');
  await expect(page.getByTestId('setup-screen')).toBeVisible();
});

test('with a parent password set, / is the child shelf', async ({ page }) => {
  await setUpParentPassword(page); // / → /setup → password → an admin page
  await page.goto(`${BASE}/`);
  await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
  // Nothing installed yet: the shelf is there, empty, and says so.
  await expect(page.getByTestId('shelf-empty')).toContainText('No games yet');
});
