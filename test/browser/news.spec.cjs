const { test, expect } = require("@playwright/test");
const { pickFeed } = require("./feeds.cjs");

const rows = page => page.locator(".story-list .story");
const row = (page, text) => rows(page).filter({ hasText: text });
const categories = page => page.getByRole("tablist", { name: "News category" });
const category = (page, name) => categories(page).getByRole("tab", { name, exact: true });
const bookmark = target => target.getByRole("button", { name: "Save for later" });

test.beforeEach(async ({ context }) => {
  await context.route("https://www.google.com/s2/favicons?**", route => route.abort());
});

async function openNews(page) {
  await page.goto("/");
  await expect(rows(page)).not.toHaveCount(0);
  await expect(categories(page)).toHaveCount(0);
  await pickFeed(page, "News");
  await expect(rows(page).first()).toBeVisible();
}

test.describe("News", () => {
  test.use({ serviceWorkers: "block" });

  test("lists headlines by category, and returns to the last one", async ({ page }) => {
    const feeds = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname === "/api/stories") feeds.push(url.searchParams.get("feed"));
    });
    await openNews(page);
    await expect(page.getByRole("tab", { name: "News", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(category(page, "Top")).toHaveAttribute("aria-selected", "true");

    const shared = row(page, "Mountain railway reopens");
    await expect(shared).toHaveCount(1);
    await expect(shared.locator(".domain")).toHaveText("wsj.com");
    await expect(shared.locator(".story-meta")).toContainText("1h ago");
    await expect(shared.locator(".story-meta")).toContainText("2 sources");
    await expect(shared.locator(".story-comments-link")).toHaveCount(0);
    const link = shared.locator(".story-title a");
    await expect(link).toHaveAttribute("href", "https://www.wsj.com/story/railway");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(row(page, "Blocked publisher")).toHaveCount(0);

    await category(page, "Tech").click();
    const lobsters = row(page, "Writing a tiny compiler");
    await expect(lobsters.locator(".story-comments-link")).toHaveText("7 comments");
    await expect(lobsters.locator(".story-comments-link")).toHaveAttribute("href", "https://lobste.rs/s/tiny");
    await expect(category(page, "Tech")).toBeFocused();

    await pickFeed(page, "Best");
    await expect(row(page, "Test discussion")).toHaveCount(1);
    await expect(row(page, "Test discussion").locator(".story-comments-link")).toHaveText("comments");
    await pickFeed(page, "News");
    await expect(category(page, "Tech")).toHaveAttribute("aria-selected", "true");
    await expect(lobsters).toHaveCount(1);
    expect(feeds).toEqual(expect.arrayContaining(["best", "news-top", "news-tech"]));
    expect(feeds).not.toContain("news-world");
  });

  test("loads the rest of a category on scroll", async ({ page }) => {
    await openNews(page);
    await expect(rows(page)).toHaveCount(12);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => rows(page).count()).toBeGreaterThan(20);
    const ids = await rows(page).evaluateAll(items => items.map(item => item.dataset.storyId));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every(id => Number(id) < 0)).toBe(true);
  });

  test("arrow keys move within each row of tabs", async ({ page, hasTouch }) => {
    test.skip(hasTouch, "Keyboard navigation");
    await openNews(page);
    await category(page, "Top").focus();
    await page.keyboard.press("ArrowRight");
    await expect(category(page, "Tech")).toBeFocused();
    await page.keyboard.press("End");
    await expect(category(page, "Science")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(category(page, "Top")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(category(page, "Tech")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: "News", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Best", exact: true })).toBeFocused();
  });

  test("a saved story is a bookmark that opens the publisher", async ({ page, context }) => {
    const reads = [];
    page.on("request", request => { if (/\/api\/(?:reader|item)/.test(request.url())) reads.push(request.url()); });
    await context.route("https://www.wsj.com/**", route => route.fulfill({ contentType: "text/html", body: "Publisher page" }));
    await openNews(page);
    await bookmark(row(page, "Mountain railway")).click();
    await expect(bookmark(row(page, "Mountain railway"))).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-save-toast]")).toContainText("Saved");

    await page.reload();
    await page.getByRole("button", { name: "Saved 1" }).click();
    const saved = row(page, "Mountain railway");
    await expect(saved).toHaveCount(1);
    await expect(saved.locator(".domain")).toHaveText("wsj.com");
    await expect(saved).not.toContainText("offline copy");
    await expect(saved.locator(".story-comments-link")).toHaveCount(0);
    const popup = page.waitForEvent("popup");
    await saved.locator(".story-title a").click();
    await expect(await popup).toHaveURL("https://www.wsj.com/story/railway");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    expect(reads).toEqual([]);

    await saved.getByLabel(/^Options for/).click();
    await saved.getByRole("button", { name: "Remove" }).click();
    await expect(rows(page)).toHaveCount(0);
  });

  test("searches news without changing the Hacker News search", async ({ page }) => {
    // The shortcut leaves a focused control alone.
    const pressSlash = async () => {
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press("/");
    };
    await openNews(page);
    await pressSlash();
    const bar = page.locator("[data-search-bar] input");
    await expect(bar).toBeFocused();
    await expect(bar).toHaveAttribute("placeholder", "Search news headlines");
    await bar.fill("mountain railway");
    await bar.press("Enter");
    await expect(row(page, "Mountain railway reopens")).toHaveCount(1);
    await expect(row(page, "Blocked publisher")).toHaveCount(0);
    await expect(page.getByLabel("Points")).toHaveCount(0);
    const input = page.getByRole("searchbox", { name: "Search news" });
    await expect(input).toHaveValue("mountain railway");
    await expect(input).toBeFocused();

    await input.fill("zebra");
    await input.press("Enter");
    await expect(row(page, "Report on zebra")).toHaveCount(1);
    await expect(row(page, "Mountain railway")).toHaveCount(0);
    await input.fill("");
    await input.press("Enter");
    await expect(page.locator("[data-list-status]")).toContainText("Search headlines from the News tabs");

    await category(page, "Top").click();
    await expect(input).toHaveCount(0);
    await pickFeed(page, "Best");
    await expect(row(page, "Test discussion")).toHaveCount(1);
    await pressSlash();
    await expect(page.locator("[data-search-bar] input")).toHaveAttribute("placeholder", "Search stories from any date");
  });

  test("a failed category can be retried", async ({ page }) => {
    let failing = true;
    await page.route("**/api/stories?feed=news-world**", route => failing
      ? route.fulfill({ status: 502, json: { error: "News is unavailable." } }) : route.continue());
    await openNews(page);
    await category(page, "World").click();
    await expect(page.locator("[data-list-status]")).toContainText("News is unavailable.");
    failing = false;
    await page.getByRole("button", { name: "Retry loading stories" }).click();
    await expect(rows(page).first()).toBeVisible();
  });
});

test("a loaded category is available offline", async ({ page, context }) => {
  await openNews(page);
  const title = await rows(page).first().locator(".story-title").innerText();
  await expect.poll(() => page.evaluate(async () =>
    (await (await caches.open("hnx-feed-v1")).keys()).some(({ url }) => url.includes("feed=news-top")))).toBe(true);
  await context.setOffline(true);
  await pickFeed(page, "Best");
  await expect(row(page, "Test discussion")).toHaveCount(1);
  await pickFeed(page, "News");
  await expect(rows(page).first()).toContainText(title);
  await category(page, "Science").click();
  await expect(page.locator("[data-list-status]")).toContainText("Reconnect to load this feed");
  await context.setOffline(false);
  await expect(rows(page).first()).toBeVisible();
});
