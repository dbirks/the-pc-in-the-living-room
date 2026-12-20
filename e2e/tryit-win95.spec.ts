/**
 * Offline browser coverage for the Windows 95 "Try it" form.
 *
 * Archive search/metadata and the same-origin file relay are fulfilled here, so
 * this test never downloads the fake 400 MB disc or the 47 MB Windows 95 source.
 * The file peek deliberately fails: the form must still let the parent type the
 * program name. No install button is clicked.
 */
import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { WIN95_OS_SOURCE, WIN98_OS_SOURCE } from '../src/catalog/win95Steps';
import { setUpParentPassword } from './helpers';

// This is an admin-form test, not a PWA/offline test. Blocking the worker keeps
// its precache from bypassing the request mocks below.
test.use({ serviceWorkers: 'block' });
test.setTimeout(120_000);

const WIN95_ID = 'PuzzleBobble2XWin95';
const WIN95_TITLE = 'Puzzle Bobble 2X (Windows 95)';
const WIN95_FILE = 'puzzle-bobble-2x.iso';
const WIN95_BYTES = 400 * 1024 * 1024;

const ZIP_ID = 'ZipOnlyDOS';
const ZIP_TITLE = 'Zip Only (DOS)';
const ZIP_FILE = 'zip-only.zip';
const ZIP_BYTES = 2_000_000;

interface FakeItem {
  id: string;
  title: string;
  fileName: string;
  fileBytes: number;
  metadata: Record<string, unknown>;
}

const WIN95_ITEM: FakeItem = {
  id: WIN95_ID,
  title: WIN95_TITLE,
  fileName: WIN95_FILE,
  fileBytes: WIN95_BYTES,
  metadata: { platform: 'Windows 95', description: 'A Windows 95 game.' },
};

const ZIP_ITEM: FakeItem = {
  id: ZIP_ID,
  title: ZIP_TITLE,
  fileName: ZIP_FILE,
  fileBytes: ZIP_BYTES,
  metadata: { description: 'A DOS game.' },
};

const JSON_HEADERS = {
  'access-control-allow-origin': '*',
  'content-type': 'application/json',
};
// A valid 1×1 PNG keeps the cover fallback from producing a needless image error.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function searchDoc(item: FakeItem): Record<string, unknown> {
  return {
    identifier: item.id,
    title: item.title,
    year: '1996',
    mediatype: 'software',
    downloads: 1,
    creator: 'Fixture publisher',
    publisher: 'Fixture publisher',
    item_size: item.fileBytes,
  };
}

function metadataBody(item: FakeItem): Record<string, unknown> {
  return {
    identifier: item.id,
    files: [
      {
        name: item.fileName,
        size: String(item.fileBytes),
        md5: '0'.repeat(32),
        sha1: '0'.repeat(40),
        format: item.fileName.endsWith('.iso') ? 'ISO Image' : 'ZIP',
      },
    ],
    metadata: {
      title: item.title,
      year: '1996',
      mediatype: 'software',
      ...item.metadata,
    },
  };
}

/**
 * Mock Archive's two public endpoints and the app's same-origin relay. Returns
 * the Range requests made for file peeks, so the test can prove that path was
 * exercised without allowing it to reach Archive.org.
 */
async function mockArchive(page: Page, items: FakeItem[]): Promise<string[]> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const peekRequests: string[] = [];

  await page.route('https://archive.org/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/advancedsearch.php') {
      await route.fulfill({
        status: 200,
        headers: JSON_HEADERS,
        body: JSON.stringify({ response: { docs: items.map(searchDoc) } }),
      });
      return;
    }
    const match = /^\/metadata\/([^/]+)$/.exec(url.pathname);
    const item = match === null ? undefined : byId.get(decodeURIComponent(match[1]!));
    if (item !== undefined) {
      await route.fulfill({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(metadataBody(item)) });
      return;
    }
    await route.fulfill({ status: 404, headers: JSON_HEADERS, body: JSON.stringify({ error: 'not in fixture' }) });
  });

  await page.route('**/api/archive/download/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const range = request.headers()['range'];
    if (range !== undefined) peekRequests.push(`${url.pathname} ${range}`);
    if (url.pathname.endsWith('/__ia_thumb.jpg')) {
      await route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG });
      return;
    }
    // peekItem turns this into an unreadable-listing result; the text input is
    // therefore the intended fallback, rather than a dropdown of fake programs.
    await route.fulfill({ status: 503, contentType: 'text/plain', body: 'fixture: file peek unavailable' });
  });

  return peekRequests;
}

async function openArchiveSearch(page: Page, item: FakeItem): Promise<string[]> {
  const peekRequests = await mockArchive(page, [item]);
  await setUpParentPassword(page);
  await expect(page.getByTestId('admin-add')).toBeVisible();
  await page.getByTestId('add-tab-search').click();
  await expect(page.getByTestId('add-search-input')).toBeVisible();
  return peekRequests;
}

test('Windows 95 ISO offers the Win95 template, includes the OS, and enables Try it', async ({ page }) => {
  const peekRequests = await openArchiveSearch(page, WIN95_ITEM);
  await page.getByTestId('add-search-input').fill('Puzzle Bobble 2X');
  await page.getByTestId('add-search-submit').click();

  const result = page.getByTestId(`add-search-result-${WIN95_ID}`);
  await expect(result).toBeVisible();
  await expect(result).toContainText('Windows 95 — try it');
  await result.click();

  const detail = page.getByTestId(`add-detail-${WIN95_ID}`);
  await expect(detail).toBeVisible();
  await expect(page.getByTestId(`add-class-${WIN95_ID}`)).toHaveText('Windows 95 — try it');
  const panel = page.getByTestId(`add-tryit-${WIN95_ID}`);
  await expect(panel).toBeVisible();

  const template = page.getByTestId(`add-tryit-template-${WIN95_ID}`);
  await expect(template).toBeVisible();
  await expect(template.locator('option')).toHaveText(['Windows 95 CD', 'Windows 98 CD']);
  await expect(template).toHaveValue('win95-cd');
  await expect(page.getByTestId(`add-tryit-win95-hint-${WIN95_ID}`)).toBeVisible();

  // 400 MiB + the published 47,310,594-byte OS source = 466,740,994 bytes,
  // displayed by the panel's >=10 MiB rule as 445 MB.
  const totalBytes = WIN95_BYTES + WIN95_OS_SOURCE.size;
  expect(totalBytes).toBe(466_740_994);
  const expectedMb = Math.round(totalBytes / (1024 * 1024));
  const sizeLine = page.getByTestId(`add-tryit-size-${WIN95_ID}`);
  await expect(sizeLine).toContainText(`Downloads ${expectedMb} MB`);
  await expect(sizeLine).toContainText('(including Windows 95 from Archive.org)');

  const install = page.getByTestId(`add-tryit-install-${WIN95_ID}`);
  await expect(install).toBeDisabled();
  const program = page.getByTestId(`add-tryit-program-${WIN95_ID}`);
  await expect(program).toBeVisible();
  await program.fill('PB2.EXE');
  await expect(install).toBeEnabled();
  await expect(install).toContainText(`Try it · install ${expectedMb} MB`);
  await expect.poll(() => peekRequests.length).toBeGreaterThan(0);

  await panel.scrollIntoViewIfNeeded();
  await mkdir('docs/screenshots/tryit-win95', { recursive: true });
  await page.screenshot({ path: 'docs/screenshots/tryit-win95/01-panel.png', fullPage: true, timeout: 30_000 });

  // The same disc can go onto Windows 98 (docs/adr/0040): its own hint and its own OS download.
  await template.selectOption('win98-cd');
  await expect(page.getByTestId(`add-tryit-win98-hint-${WIN95_ID}`)).toBeVisible();
  // Over a GiB the panel switches to one decimal of GB: 400 MiB + 701,683,555 B reads "1.0 GB".
  const win98Gb = ((WIN95_BYTES + WIN98_OS_SOURCE.size) / 1024 ** 3).toFixed(1);
  await expect(sizeLine).toContainText(`Downloads ${win98Gb} GB`);
  await expect(sizeLine).toContainText('(including Windows 98 from Archive.org)');
  // Deliberately do not click install: that would fetch the OS and disc.
});

test('a zip-only item does not offer the Windows 95 template', async ({ page }) => {
  await openArchiveSearch(page, ZIP_ITEM);
  await page.getByTestId('add-search-input').fill('Zip Only');
  await page.getByTestId('add-search-submit').click();

  const result = page.getByTestId(`add-search-result-${ZIP_ID}`);
  await expect(result).toBeVisible();
  await result.click();
  await expect(page.getByTestId(`add-detail-${ZIP_ID}`)).toBeVisible();

  const panel = page.getByTestId(`add-tryit-${ZIP_ID}`);
  await expect(panel).toBeVisible();
  const template = page.getByTestId(`add-tryit-template-${ZIP_ID}`);
  await expect(template).toBeVisible();
  await expect(template.locator('option[value="win95-cd"]')).toHaveCount(0);
  await expect(template.locator('option')).toHaveText(['DOS game (hard-disk folder)', 'Windows 3.1 CD']);
});
