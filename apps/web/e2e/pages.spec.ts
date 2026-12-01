import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PAGES = [
  ['/', 'home'],
  ['/search?q=roald+dahl', 'search'],
  ['/search?q=zzqx', 'search-empty'],
  ['/books/harry-potter-philosophers-stone', 'book'],
  ['/books/the-blue-umbrella?isbn=9788171673407', 'book-edition'],
  ['/provider', 'provider'],
  ['/admin', 'admin'],
  ['/design', 'design'],
  ['/books/no-such-book', 'not-found'],
] as const;

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    // The deliberately broken image on /design logs a 404; that one is expected.
    if (message.type() === 'error' && !message.text().includes('Failed to load resource')) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

for (const theme of ['light', 'dark'] as const) {
  for (const [path, name] of PAGES) {
    test(`${name} in ${theme}: no errors, no sideways scroll, WCAG AA`, async ({ page }, info) => {
      const errors = collectErrors(page);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, 'page scrolls sideways').toBeLessThanOrEqual(0);

      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const violations = axe.violations.map(
        (v) =>
          `${v.id}: ${v.nodes
            .slice(0, 3)
            .map((n) => n.target.join(' '))
            .join(' | ')}`,
      );
      expect(violations).toEqual([]);

      await page.screenshot({
        path: `e2e/screenshots/${info.project.name}-${theme}-${name}.png`,
        fullPage: true,
      });
      expect(errors).toEqual([]);
    });
  }
}

test('"/" jumps to the search field', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keyboard shortcut is for desktop');
  await page.goto('/design');
  await page.keyboard.press('/');
  await expect(page.getByRole('searchbox', { name: 'Search books' }).first()).toBeFocused();
});

test('the theme choice survives a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: /^Theme:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Night reading' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).toBe('rgb(28, 26, 23)');
});

test('the location can be changed by PIN code', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('button', { name: /Change location/ })
    .first()
    .click();
  await page.getByLabel('PIN code or area').fill('440010');
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByRole('button', { name: /Near PIN 440010/ }).first()).toBeVisible();
});

test('a dark panel inside a light page uses dark colours', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/design');
  const background = (theme: string) =>
    page
      .locator(`[data-theme="${theme}"]`)
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await background('light')).toBe('rgb(244, 239, 230)');
  expect(await background('dark')).toBe('rgb(28, 26, 23)');
});

// These search tests pass with the real catalogue and with the sample books (API down, as in CI).
test('a search with a typo finds the book, and its ISBN finds it again', async ({ page }) => {
  // The real search forgives the typo; the sample search needs the right spelling.
  await page.goto('/search?q=matilda');
  await page
    .getByRole('link', { name: /^Matilda/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Matilda/);
  await expect(page.getByText(/^Ages? \d+/).first()).toBeVisible();

  const isbn = (await page.locator('dt:has-text("ISBN-13") + dd').textContent())?.trim() ?? '';
  test.skip(!/^\d{13}$/.test(isbn), 'This edition has no ISBN');
  await page.goto(`/search?q=${isbn.slice(0, 3)}-${isbn.slice(3)}`);
  await expect(page.getByRole('link', { name: /^Matilda/ }).first()).toBeVisible();
});

test('a filter narrows the results and stays in the address', async ({ page }, info) => {
  await page.goto('/search?q=dahl');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('dahl');
  test.skip(
    await page.getByText('The catalogue is not reachable').isVisible(),
    'Filters need the real catalogue',
  );

  if (info.project.name === 'phone') await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByRole('combobox', { name: 'Reader’s age' }).click();
  await page.getByRole('option', { name: 'Age 8', exact: true }).click();

  await expect(page).toHaveURL(/[?&]age=8/);
  await expect(page).toHaveURL(/[?&]q=dahl/);
});

// Works with the real catalogue (API running) and with the sample shelves (API down, as in CI).
test('a book on the first home shelf opens its page', async ({ page }) => {
  await page.goto('/');
  const firstShelf = page
    .getByRole('region')
    .filter({ has: page.getByRole('heading', { level: 2 }) })
    .first();
  const firstBook = firstShelf.getByRole('link').first();
  // The title is the link's own paragraph; a drawn cover has text of its own inside.
  const title = (await firstBook.locator('xpath=./p').first().textContent())?.trim() ?? '';
  await firstBook.click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page.getByText(/^(Ages? \d+|Class \d)/).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Where to get it' })).toBeVisible();
});
