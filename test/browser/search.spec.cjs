const { test, expect } = require("@playwright/test");

const rows = page => page.locator(".story-list .story");
const feedSearchBar = page => page.locator("[data-search-bar] input");
const searchToggle = page => page.locator(".topbar").getByRole("button", { name: "Search", exact: true });
const now = Math.floor(Date.now() / 1000);
const result = (id, over = {}) => ({
  id, title: `Result ${id}`, url: `https://publisher.example/${id}`, domain: "publisher.example", points: 100 + id, comments: 10 + id, time: now - 3600, ...over,
});

test.beforeEach(async ({ context }) => {
  await context.route("https://www.google.com/s2/favicons?**", route => route.abort());
});

test.describe("Search", () => {
  test.use({ serviceWorkers: "block", timezoneId: "America/Boise", locale: "en-US" });

  test("the magnifier reveals the bar, focuses it, and closes it again", async ({ page, hasTouch }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    const toggle = searchToggle(page);
    const input = feedSearchBar(page);
    const activate = () => hasTouch ? toggle.tap() : toggle.click();
    await expect(input).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await activate();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(input).toBeInViewport();
    await expect(input).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await input.fill("sqlite");
    await activate();
    await expect(input).toBeHidden();
    await activate();
    await expect(input).toHaveValue("sqlite");
    await input.press("Escape");
    await expect(input).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test("asks for a query first, then lists matching stories with their points and comments", async ({ page }) => {
    const requests = [];
    await page.route("**/api/stories?feed=search*", route => {
      requests.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 2, total: 2, hasMore: false,
        stories: [result(1), result(2, { time: Date.UTC(2015, 5, 3) / 1000 })] } });
    });
    await page.goto("/");
    await searchToggle(page).click();
    await feedSearchBar(page).press("Enter");
    await expect(page.getByLabel("Search stories")).toBeFocused();
    await expect(page.locator("[data-list-status]")).toContainText("from any date");
    expect(requests).toHaveLength(0);

    await page.getByLabel("Search stories").fill("rust");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(rows(page).locator(".story-title")).toHaveText(["Result 1", "Result 2"]);
    await expect(rows(page).first().locator(".story-meta")).toContainText("101 points");
    await expect(rows(page).first().locator(".story-comments-link")).toHaveText("11 comments");
    await expect(rows(page).nth(1).locator("[data-story-age]")).toContainText("2015");
    expect(requests[0].get("q")).toBe("rust");
    expect(requests[0].has("range")).toBe(false);
  });

  test("searches straight from the box above a feed, and keeps it off Saved and WSJ", async ({ page }) => {
    const requests = [];
    await page.route("**/api/stories?feed=search*", route => {
      requests.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 1, total: 1, hasMore: false, stories: [result(4)] } });
    });
    await page.goto("/");
    await expect(feedSearchBar(page)).toBeHidden();
    await page.keyboard.press("/");
    await expect(feedSearchBar(page)).toBeFocused();
    await page.keyboard.type("duckdb");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("searchbox")).toBeFocused();
    await expect(rows(page).locator(".story-title")).toHaveText(["Result 4"]);
    await expect(feedSearchBar(page)).toHaveCount(0);
    expect(requests[0].get("q")).toBe("duckdb");

    await page.getByRole("tab", { name: "Best" }).click();
    await expect(rows(page).locator(".story-title")).toHaveText(["Test discussion"]);
    await expect(feedSearchBar(page)).toBeHidden();
    await page.getByRole("tab", { name: /WSJ/ }).click();
    await expect(searchToggle(page)).toHaveCount(0);
    await page.getByRole("tab", { name: "Saved" }).click();
    await expect(searchToggle(page)).toHaveCount(0);
  });

  test("sends the date range and other filters, and searches again when one changes", async ({ page }) => {
    const requests = [];
    await page.route("**/api/stories?feed=search*", route => {
      requests.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 1, total: 1, hasMore: false, stories: [result(3)] } });
    });
    await page.goto("/");
    await searchToggle(page).click();
    await feedSearchBar(page).press("Enter");
    await page.getByLabel("Search stories").fill("sqlite");
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(1);

    await page.locator("[data-search-form]").getByLabel("Date").selectOption("year");
    await expect.poll(() => requests.at(-1).get("range")).toBe("year");
    await page.locator("[data-search-form]").getByLabel("Sort").selectOption("date");
    await page.locator("[data-search-form]").getByLabel("Points").selectOption("100");
    await page.locator("[data-search-form]").getByLabel("Comments").selectOption("50");
    await expect.poll(() => Object.fromEntries(requests.at(-1))).toMatchObject({
      q: "sqlite", range: "year", sort: "date", points: "100", comments: "50",
    });

    await page.locator("[data-search-form]").getByLabel("Date").selectOption("custom");
    await page.locator("[data-search-form]").getByLabel("From", { exact: true }).fill("2019-01-01");
    await page.locator("[data-search-form]").getByLabel("To", { exact: true }).fill("2019-12-31");
    await expect.poll(() => Object.fromEntries(requests.at(-1))).toMatchObject({ range: "custom", from: "2019-01-01", to: "2019-12-31" });
    // The form keeps its choices after the list reloads.
    await expect(page.locator("[data-search-form]").getByLabel("Points")).toHaveValue("100");
    await expect(page.locator("[data-search-form]").getByLabel("From", { exact: true })).toHaveValue("2019-01-01");
  });

  test("uses local dates across a clock change and keeps the last valid range", async ({ page }) => {
    const requests = [];
    const start = Date.UTC(2026, 2, 8, 7) / 1000;
    const end = Date.UTC(2026, 2, 9, 6) / 1000;
    const stories = [
      result(1, { time: start - 1 }),
      ...Array.from({ length: 15 }, (_, index) => result(index + 2, { time: start + index })),
      result(17, { time: end - 1 }),
      result(18, { time: end }),
    ];
    await page.route("**/api/stories?feed=search*", route => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(Object.fromEntries(params));
      const offset = Number(params.get("offset"));
      const limit = Number(params.get("limit"));
      const matching = stories.filter(({ time }) =>
        (!params.has("fromTs") || time >= Number(params.get("fromTs"))) &&
        (!params.has("beforeTs") || time < Number(params.get("beforeTs"))));
      const nextOffset = Math.min(offset + limit, matching.length);
      return route.fulfill({ json: { feed: "search", offset, nextOffset, total: matching.length,
        hasMore: nextOffset < matching.length, stories: matching.slice(offset, nextOffset) } });
    });
    await page.goto("/");
    await searchToggle(page).click();
    await feedSearchBar(page).fill("dates");
    await feedSearchBar(page).press("Enter");
    const form = page.locator("[data-search-form]");
    await form.getByLabel("Date").selectOption("custom");
    const from = form.getByLabel("From", { exact: true });
    const to = form.getByLabel("To", { exact: true });
    await from.fill("2026-03-08");
    await expect.poll(() => requests.at(-1)).toMatchObject({ fromTs: String(start) });
    expect(requests.at(-1)).not.toHaveProperty("beforeTs");
    await to.fill("2026-03-08");
    await expect.poll(() => requests.at(-1)).toMatchObject({ fromTs: String(start), beforeTs: String(end) });
    await expect(rows(page)).toHaveCount(12);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(rows(page)).toHaveCount(16);
    expect(requests.at(-1)).toMatchObject({ offset: "12", fromTs: String(start), beforeTs: String(end) });
    await expect(rows(page).last().locator("[data-story-age]")).toHaveText("Mar 8, 2026");
    await expect(rows(page).locator(".story-title")).toHaveText(stories.slice(1, 17).map(story => story.title));

    const requestCount = requests.length;
    await from.fill("2026-03-09");
    await expect(form.getByRole("alert")).toHaveText("From must be on or before To.");
    await expect(to).toHaveAttribute("aria-invalid", "true");
    await form.getByRole("button", { name: "Search", exact: true }).click();
    await expect(rows(page)).toHaveCount(16);
    expect(requests).toHaveLength(requestCount);
    await expect(from).toHaveValue("2026-03-09");
    await expect(to).toHaveValue("2026-03-08");

    await from.fill("");
    await expect.poll(() => requests.at(-1)).toMatchObject({ beforeTs: String(end), offset: "0" });
    expect(requests.at(-1)).not.toHaveProperty("fromTs");
    await expect(form.getByRole("alert")).toBeHidden();
  });

  test("keeps keyboard focus through search, filter changes, and a slow failure", async ({ page, hasTouch }) => {
    let finishSortRequest;
    const holdSortRequest = new Promise(resolve => { finishSortRequest = resolve; });
    await page.route("**/api/stories?feed=search*", async route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("sort") === "date") {
        await holdSortRequest;
        return route.fulfill({ status: 502, json: { error: "Search is unavailable." } });
      }
      return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 1, total: 1, hasMore: false, stories: [result(1)] } });
    });
    try {
      await page.goto("/");
      await searchToggle(page).click();
      await feedSearchBar(page).fill("focus");
      await feedSearchBar(page).press("Enter");
      const form = page.locator("[data-search-form]");
      const query = form.getByRole("searchbox");
      await expect(query).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(query).toBeFocused();
      await page.keyboard.press("Tab");
      const submit = form.getByRole("button", { name: "Search", exact: true });
      await expect(submit).toBeFocused();
      await page.keyboard.press("Space");
      await expect(submit).toBeFocused();
      await page.keyboard.press("Tab");
      const dateRange = form.getByLabel("Date");
      await expect(dateRange).toBeFocused();
      await dateRange.selectOption("custom");
      const from = form.getByLabel("From", { exact: true });
      await page.keyboard.press("Tab");
      await expect(from).toBeFocused();
      await from.fill("2026-03-08");
      await expect(from).toBeFocused();
      const to = form.getByLabel("To", { exact: true });
      if (!hasTouch) {
        // Tab moves from the month to the day. Two increments must edit the same segment.
        await page.keyboard.press("Tab");
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("ArrowUp");
        await expect(from).toHaveValue("2026-03-10");
        // Chromium can also put the native calendar button in the tab order.
        for (let step = 0; step < 4 && await from.evaluate(field => field === document.activeElement); step += 1) {
          await page.keyboard.press("Tab");
        }
        await expect(to).toBeFocused();
      }
      await to.fill("2030-01-01");
      const sort = form.getByLabel("Sort");
      await sort.focus();
      await sort.selectOption("date");
      await expect(sort).toHaveValue("date");
      await expect(sort).toBeFocused();
      await page.keyboard.press("Tab");
      const points = form.getByLabel("Points");
      await expect(points).toBeFocused();
      finishSortRequest();
      await expect(page.locator("[data-list-status]")).toContainText("Search is unavailable.");
      await expect(points).toBeFocused();
    } finally {
      finishSortRequest();
    }
  });

  test("loads more results as the list scrolls, and says when nothing matches", async ({ page }) => {
    await page.route("**/api/stories?feed=search*", route => {
      const params = new URL(route.request().url()).searchParams;
      const offset = Number(params.get("offset"));
      if (params.get("q") === "nothing") {
        return route.fulfill({ json: { feed: "search", offset, nextOffset: offset ? 140 : 120,
          total: 140, hasMore: offset === 0, stories: [] } });
      }
      const stories = Array.from({ length: Number(params.get("limit")) }, (_, i) => result(offset + i + 1));
      return route.fulfill({ json: { feed: "search", offset, nextOffset: offset + stories.length, total: 200, hasMore: true, stories } });
    });
    await page.goto("/");
    await page.keyboard.press("/");
    await page.getByLabel("Search stories").fill("many");
    await page.keyboard.press("Enter");
    await expect(rows(page)).toHaveCount(12);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => rows(page).count()).toBeGreaterThan(12);

    await page.getByLabel("Search stories").fill("nothing");
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-list-status]")).toHaveText("No stories match this search.");
  });

  for (const back of ["browser", "in app"]) {
    test(`returns with the same search results and cursor using Back ${back}`, async ({ page }) => {
      const offsets = [];
      let discussionOpened = false;
      await page.route("**/api/stories?feed=search*", route => {
        const params = new URL(route.request().url()).searchParams;
        const offset = Number(params.get("offset"));
        const limit = Number(params.get("limit"));
        offsets.push(offset);
        const firstId = discussionOpened && offset === 0 ? 200 : offset + 1;
        const stories = Array.from({ length: limit }, (_, index) => result(firstId + index));
        return route.fulfill({ json: { feed: "search", offset, nextOffset: offset + limit,
          hasMore: offset < 42, stories } });
      });
      await page.goto("/");
      await searchToggle(page).click();
      await feedSearchBar(page).fill("paging");
      await feedSearchBar(page).press("Enter");
      await expect(rows(page)).toHaveCount(12);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(rows(page)).toHaveCount(42);
      const rendered = await rows(page).locator(".story-title").allTextContents();
      const discussion = rows(page).nth(19).locator(".story-comments-link");
      await discussion.focus();
      const scrollY = await page.evaluate(() => window.scrollY);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/#\/item\/20$/);
      await expect(page.getByRole("link", { name: "back", exact: true })).toBeVisible();
      discussionOpened = true;
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 61_000;
      });
      if (back === "browser") await page.goBack();
      else await page.getByRole("link", { name: "back", exact: true }).click();
      await expect(discussion).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
      expect(await rows(page).locator(".story-title").allTextContents()).toEqual(rendered);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect(rows(page)).toHaveCount(72);
      expect(offsets).toEqual([0, 12, 42]);
    });
  }

  test("shows a retryable error without losing the form", async ({ page }) => {
    await page.route("**/api/stories?feed=search*", route => route.fulfill({ status: 429, json: { error: "Too many searches. Try again in a minute." } }));
    await page.goto("/");
    await searchToggle(page).click();
    await feedSearchBar(page).press("Enter");
    await page.getByLabel("Search stories").fill("busy");
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-list-status], .status").filter({ hasText: /Too many searches|Could not load/ }).first()).toBeVisible();
    await expect(page.getByLabel("Search stories")).toHaveValue("busy");
  });
});
