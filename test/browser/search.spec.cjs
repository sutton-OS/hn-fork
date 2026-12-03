const { test, expect } = require("@playwright/test");

const rows = page => page.locator(".story-list .story");
const feedSearchBar = page => page.locator("[data-search-bar] input");
const now = Math.floor(Date.now() / 1000);
const result = (id, over = {}) => ({
  id, title: `Result ${id}`, url: `https://publisher.example/${id}`, domain: "publisher.example", points: 100 + id, comments: 10 + id, time: now - 3600, ...over,
});

test.beforeEach(async ({ context }) => {
  await context.route("https://www.google.com/s2/favicons?**", route => route.abort());
});

test.describe("Search", () => {
  test.use({ serviceWorkers: "block" });

  test("asks for a query first, then lists matching stories with their points and comments", async ({ page }) => {
    const requests = [];
    await page.route("**/api/stories?feed=search*", route => {
      requests.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 2, total: 2, hasMore: false,
        stories: [result(1), result(2, { time: Date.UTC(2015, 5, 3) / 1000 })] } });
    });
    await page.goto("/");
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
    await expect(feedSearchBar(page)).toBeVisible();
    await page.keyboard.press("/");
    await expect(feedSearchBar(page)).toBeFocused();
    await page.keyboard.type("duckdb");
    await page.keyboard.press("Enter");
    await expect(rows(page).locator(".story-title")).toHaveText(["Result 4"]);
    await expect(feedSearchBar(page)).toHaveCount(0);
    expect(requests[0].get("q")).toBe("duckdb");

    await page.getByRole("tab", { name: "Best" }).click();
    await expect(rows(page).locator(".story-title")).toHaveText(["Test discussion"]);
    await page.getByRole("tab", { name: "Saved" }).click();
    await expect(feedSearchBar(page)).toHaveCount(0);
  });

  test("sends the date range and other filters, and searches again when one changes", async ({ page }) => {
    const requests = [];
    await page.route("**/api/stories?feed=search*", route => {
      requests.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 1, total: 1, hasMore: false, stories: [result(3)] } });
    });
    await page.goto("/");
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

  test("loads more results as the list scrolls, and says when nothing matches", async ({ page }) => {
    await page.route("**/api/stories?feed=search*", route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("q") === "nothing") {
        return route.fulfill({ json: { feed: "search", offset: 0, nextOffset: 0, total: 0, hasMore: false, stories: [] } });
      }
      const offset = Number(params.get("offset"));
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

  test("shows a retryable error without losing the form", async ({ page }) => {
    await page.route("**/api/stories?feed=search*", route => route.fulfill({ status: 429, json: { error: "Too many searches. Try again in a minute." } }));
    await page.goto("/");
    await feedSearchBar(page).press("Enter");
    await page.getByLabel("Search stories").fill("busy");
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-list-status], .status").filter({ hasText: /Too many searches|Could not load/ }).first()).toBeVisible();
    await expect(page.getByLabel("Search stories")).toHaveValue("busy");
  });
});
