const { test, expect } = require("@playwright/test");

const publisher = "https://publisher.example";
const article = { title: "Inside the article", byline: "A. Writer", siteName: "Publisher",
  html: "<p>" + "Article paragraph. ".repeat(40) + "</p>", textLength: 720 };

async function mockFeed(page, { decision = { embeddable: true, reason: "allowed" }, readable = true } = {}) {
  await page.context().route(publisher + "/**", route => route.fulfill({ contentType: "text/html", body: "<p>Live publisher page</p>" }));
  await page.route("https://www.google.com/s2/favicons?**", route => route.abort());
  const stories = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, title: "Headline " + (i + 1),
    url: publisher + (i === 0 ? "/file.pdf" : "/article/" + i) }));
  await page.route("**/api/stories?**", route => route.fulfill({ json: { stories, nextOffset: stories.length, hasMore: false } }));
  await page.route("**/api/item?**", route => {
    const id = Number(new URL(route.request().url()).searchParams.get("id"));
    return route.fulfill({ json: stories[id - 1] });
  });
  await page.route("**/api/embeddable?**", route => route.fulfill({ json: decision }));
  await page.route("**/api/reader?**", route => route.fulfill(readable ? { json: article } : { status: 422, json: { error: "Too short" } }));
}

test("headlines and files open the publisher directly on every device", async ({ page, hasTouch }) => {
  await mockFeed(page);
  const previews = [];
  page.on("request", request => {
    if (/\/api\/(?:embeddable|reader)\?/.test(request.url())) previews.push(request.url());
  });
  await page.goto("/");
  const entries = await page.evaluate(() => history.length);
  for (const [name, path] of [["Headline 1", "/file.pdf"], ["Headline 2", "/article/1"]]) {
    const link = page.getByRole("link", { name, exact: true });
    const popup = page.waitForEvent("popup");
    if (hasTouch) await link.tap();
    else await link.click();
    const tab = await popup;
    if (path !== "/file.pdf") await expect(tab).toHaveURL(publisher + path);
    await tab.close();
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(entries);
  expect(previews).toEqual([]);
});

// The sheet opens only from an alert.
test.describe("alert preview", () => {
  const sheet = page => page.getByRole("dialog", { name: "Headline 2", exact: true });
  const site = page => page.frameLocator(".preview-content iframe").getByText("Live publisher page");

  test("switches between site and reader, and closes every way", async ({ page, context, hasTouch }) => {
    await mockFeed(page);
    for (const method of ["close", "escape", "back", ...(hasTouch ? ["swipe"] : [])]) {
      await page.goto("/?story=2");
      const dialog = sheet(page);
      await expect(site(page)).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Close preview" })).toBeFocused();
      if (method === "close") {
        await dialog.getByRole("button", { name: "Switch to Reader" }).click();
        await expect(dialog.getByRole("heading", { name: article.title })).toBeVisible();
        const popup = page.waitForEvent("popup");
        await dialog.getByRole("link", { name: "Open in browser" }).click();
        const tab = await popup;
        await expect(tab).toHaveURL(publisher + "/article/1");
        await tab.close();
        await dialog.getByRole("button", { name: "Switch to Site" }).click();
        await dialog.getByRole("button", { name: "Close preview" }).click();
      } else if (method === "back") await page.goBack();
      else if (method === "escape") await page.keyboard.press("Escape");
      else {
        await expect.poll(() => dialog.locator(".preview-panel").evaluate(el => Math.round(el.getBoundingClientRect().bottom - innerHeight))).toBe(0);
        const box = await dialog.locator("header").boundingBox();
        const touch = await context.newCDPSession(page);
        const swipe = (type, dy) => touch.send("Input.dispatchTouchEvent", { type,
          touchPoints: type === "touchEnd" ? [] : [{ x: 55, y: box.y + 15 + dy }] });
        await swipe("touchStart", 0);
        await swipe("touchMove", 70);
        await swipe("touchMove", 150);
        await swipe("touchEnd");
        await touch.detach();
      }
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(/\/$/);
      expect(await page.evaluate(() => history.state?.sheet)).toBeFalsy();
    }
  });

  test("a reload keeps the alert open, and Back closes it", async ({ page }) => {
    await mockFeed(page);
    await page.goto("/?story=2");
    await expect(site(page)).toBeVisible();
    const entries = await page.evaluate(() => history.length);
    await page.reload();
    await expect(site(page)).toBeVisible();
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
  });

  test("frame denial shows Reader and wraps focus", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockFeed(page, { decision: { embeddable: false, reason: "x-frame-options" } });
    await page.goto("/?story=2");
    const dialog = sheet(page);
    await expect(dialog.locator("h1")).toHaveText(article.title);
    await expect(dialog.locator("iframe")).toHaveCount(0);
    await expect(dialog.locator(".preview-panel")).toHaveCSS("transition-duration", "0s");
    await dialog.getByRole("link", { name: "HN discussion" }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.locator("article")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("link", { name: "HN discussion" })).toBeFocused();
  });

  test("Reader appears while the publisher check is pending and keeps its place when Site loads", async ({ page }) => {
    await mockFeed(page);
    const probe = Promise.withResolvers();
    await page.route("**/api/embeddable?**", async route => { await probe.promise; await route.fallback(); });
    try {
      await page.clock.install();
      const readerReady = page.waitForResponse("**/api/reader?**");
      await page.goto("/?story=2");
      await readerReady;
      await page.clock.fastForward(2100);
      const dialog = sheet(page);
      const heading = dialog.getByRole("heading", { name: article.title });
      await expect(heading).toBeVisible();
      await expect(dialog.locator("iframe")).toHaveCount(0);
      probe.resolve();
      const toggle = dialog.getByRole("button", { name: "Switch to Site" });
      await expect(toggle).toBeVisible();
      await expect(heading).toBeVisible();
      await toggle.click();
      await expect(site(page)).toBeVisible();
      await expect(heading).toBeHidden();
    } finally { probe.resolve(); }
  });

  test("a stalled site shows Reader early and is removed when it times out", async ({ page }) => {
    await mockFeed(page);
    const held = Promise.withResolvers();
    await page.route(publisher + "/article/1", async route => { await held.promise; await route.abort().catch(() => {}); });
    try {
      await page.clock.install();
      const pending = page.waitForRequest(publisher + "/article/1");
      await page.goto("/?story=2");
      await pending;
      const dialog = sheet(page);
      await page.clock.fastForward(2100);
      await expect(dialog.getByRole("heading", { name: article.title })).toBeVisible();
      await expect(dialog.locator("iframe")).toBeHidden();
      await page.clock.fastForward(6100);
      await expect(dialog.locator("iframe")).toHaveCount(0);
    } finally { held.resolve(); }
  });

  test("an unreadable page keeps both external links", async ({ page }) => {
    await mockFeed(page, { decision: { embeddable: false, reason: "frame-ancestors" }, readable: false });
    await page.goto("/?story=2");
    const links = sheet(page).getByRole("link", { name: "Open in browser" });
    await expect(links).toHaveCount(2);
    const popup = page.waitForEvent("popup");
    await links.last().click();
    await expect(await popup).toHaveURL(publisher + "/article/1");
  });
});
