const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const {
  NEWS_CATEGORIES, NEWS_LIMITS, NEWS_SOURCES, articleURL, cleanTitle, createNewsSource, decodeText, parseFeed, parseLobsters,
  rankItems, toStory,
} = require("../lib/news");

const originalFetch = global.fetch;
const originalNow = Date.now;
afterEach(() => { global.fetch = originalFetch; Date.now = originalNow; });

const NOW = Date.parse("2026-12-28T18:00:00Z");
const HOUR = 3_600_000;
const source = { name: "Example" };
const escape = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>${items.map((item) => `
  <item><title>${escape(item.title)}</title><link>${escape(item.link)}</link>
  ${item.date === null ? "" : `<pubDate>${new Date(item.date ?? Date.now() - HOUR).toUTCString()}</pubDate>`}
  ${item.source ? `<source url="${item.source[1]}">${item.source[0]}</source>` : ""}</item>`).join("")}</channel></rss>`;
const WORDS = ["harbor", "orchard", "glacier", "violin", "copper", "lantern", "saddle", "meadow"];

/** Every feed answers with its own stories, unless `override` returns something for its URL. */
function mockFeeds(override = () => undefined) {
  const requests = [];
  global.fetch = async (url) => {
    requests.push(String(url));
    const replaced = await override(String(url));
    if (replaced !== undefined) return typeof replaced === "string" ? new Response(replaced) : replaced;
    if (url === "https://lobste.rs/hottest.json") return Response.json([]);
    const slug = String(url).replace(/[^a-z0-9]/gi, "").toLowerCase();
    const host = String(url).includes("/public/rss/") && !String(url).includes("mw_") ? "www.wsj.com" : `${slug.slice(5, 40)}.example`;
    return new Response(rss(WORDS.map((word, index) => ({ title: `${slug} ${word}${index} opens`, link: `https://${host}/news/${slug}-${index}` }))));
  };
  return requests;
}

function loadHandler() {
  for (const file of ["../lib/news-api", "../lib/search-api", "../api/stories"]) delete require.cache[require.resolve(file)];
  return require("../api/stories");
}

async function get(handler, query) {
  const res = {
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    send(body) { this.body = JSON.parse(body); },
  };
  await handler({ method: "GET", query, headers: {}, socket: { remoteAddress: "127.0.0.1" } }, res);
  return res;
}

const item = (over) => ({
  title: "Untitled story", url: "https://a.example/1", domain: "a.example", source: "A", time: NOW - HOUR,
  isRedirect: false, feedRank: 0, weight: 1, ...over,
});

describe("news sources", () => {
  it("has WSJ in every category it covers, and no BBC or Hacker News feed", () => {
    for (const category of ["top", "tech", "world", "business"]) {
      assert.ok(NEWS_SOURCES[category].some(({ name }) => name === "WSJ"), category);
    }
    for (const { name, url } of NEWS_CATEGORIES.flatMap((category) => NEWS_SOURCES[category])) {
      assert.doesNotMatch(`${name} ${url}`, /bbc|hacker.?news|ycombinator/i);
    }
  });

  it("drops BBC and Hacker News stories that arrive through another source", () => {
    const items = parseFeed(rss([
      { title: "Storm reaches the coast - BBC", link: "https://news.google.com/rss/articles/1", source: ["BBC", "https://www.bbc.com"] },
      { title: "Storm moves inland - BBC News", link: "https://news.google.com/rss/articles/2", source: ["BBC News", "https://news.google.com"] },
      { title: "Direct link to a story", link: "https://www.bbc.co.uk/news/articles/3" },
      { title: "Feeds host link to a story", link: "https://feeds.bbci.co.uk/news/4" },
      { title: "A discussion about compilers", link: "https://news.ycombinator.com/item?id=5" },
      { title: "BBC licence fee to rise, minister says - Reuters", link: "https://news.google.com/rss/articles/6", source: ["Reuters", "https://www.reuters.com"] },
      { title: "A site with a similar name", link: "https://notbbc.com/7" },
    ]), { name: "Google News" });
    assert.deepEqual(items.map(({ domain }) => domain), ["reuters.com", "notbbc.com"]);
    const [story] = parseLobsters(JSON.stringify([
      { title: "Linked from HN", url: "https://news.ycombinator.com/item?id=1", created_at: "2026-12-28T10:00:00Z" },
      { title: "BBC Micro emulator", url: "https://emulator.example/", created_at: "2026-12-28T10:00:00Z", score: 9, comment_count: 4, comments_url: "https://lobste.rs/s/x" },
    ]));
    assert.equal(story.domain, "emulator.example");
    assert.equal(story.commentsUrl, "https://lobste.rs/s/x");
  });
});

describe("news feed parsing", () => {
  it("decodes text and strips markup, but keeps a plain less-than sign", () => {
    assert.equal(decodeText("AI &amp; <b>Robotics</b> &#x2014; What&#39;s Next&hellip;"), "AI & Robotics — What's Next…");
    assert.equal(decodeText("AT&amp;amp;T earnings beat"), "AT&T earnings beat");
    assert.equal(decodeText("Why 1 &lt; 2 matters"), "Why 1 < 2 matters");
    assert.equal(decodeText("&#xD800; &#1114112; &bogus;"), "&#xD800; &#1114112; &bogus;");
  });

  it("removes a publisher only from the end of a headline", () => {
    assert.equal(cleanTitle("New Battery Cuts Charge Time - Reuters", "Reuters"), "New Battery Cuts Charge Time");
    assert.equal(cleanTitle("Everything we know about Reuters", "Reuters"), "Everything we know about Reuters");
    assert.equal(cleanTitle("Short - Reuters", "Reuters"), "Short - Reuters");
  });

  it("removes tracking parameters and rejects links that are not web pages", () => {
    assert.equal(articleURL("https://a.example/story/?utm_source=rss&fbclid=1&id=42#notes").href, "https://a.example/story/?id=42#notes");
    for (const url of ["javascript:alert(1)", "ftp://a.example/", "https://user:pass@a.example/", "nonsense"]) assert.equal(articleURL(url), null, url);
  });

  it("keeps WSJ news and leaves out its opinion, shopping and lifestyle pages", () => {
    assert.equal(articleURL("https://www.wsj.com/world/story-1?mod=rss#x").href, "https://www.wsj.com/world/story-1");
    for (const path of ["", "opinion/a", "buyside/b", "lifestyle/c", "style/d", "arts-culture/e"]) {
      assert.equal(articleURL(`https://www.wsj.com/${path}`), null, path);
    }
  });

  it("leaves out WSJ opinion pieces behind a Google News redirect", () => {
    const wsj = ["WSJ", "https://www.wsj.com"];
    const items = parseFeed(rss([
      { title: "Opinion | Should Rates Be Capped? - WSJ", link: "https://news.google.com/rss/articles/1", source: wsj },
      { title: "Fed Officials Split on Rates - WSJ", link: "https://news.google.com/rss/articles/2", source: wsj },
    ]), { name: "Google News" });
    assert.deepEqual(items.map(({ title }) => title), ["Fed Officials Split on Rates"]);
  });

  it("reads Google News redirects, CDATA, and Atom links", () => {
    const [redirect] = parseFeed(rss([{ title: "Markets rally after report - Bloomberg", link: "https://news.google.com/rss/articles/1", source: ["Bloomberg", "https://www.bloomberg.com"] }]), source);
    assert.deepEqual([redirect.title, redirect.domain, redirect.isRedirect], ["Markets rally after report", "bloomberg.com", true]);
    const [cdata] = parseFeed(`<rss><channel><item><title><![CDATA[Quakes & floods]]></title>
      <link>https://a.example/1?a=1&amp;b=2</link><pubDate>Mon, 28 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>`, source);
    assert.deepEqual([cdata.title, cdata.url], ["Quakes & floods", "https://a.example/1?a=1&b=2"]);
    const [atom] = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">USB-C &amp;#8217;26 update</title>
      <link rel="enclosure" href="https://cdn.example/a.jpg"/><link rel="alternate" href="https://b.example/usb-c"/>
      <published>2026-12-28T10:30:00Z</published></entry></feed>`, source);
    assert.deepEqual([atom.title, atom.url, atom.time], ["USB-C ’26 update", "https://b.example/usb-c", Date.parse("2026-12-28T10:30:00Z")]);
  });

  it("skips undated stories, never dates one in the future, and rejects pages that are not feeds", () => {
    const items = parseFeed(rss([
      { title: "No date on this one", link: "https://a.example/1", date: null },
      { title: "Scheduled for tomorrow", link: "https://a.example/2", date: NOW + 24 * HOUR },
    ]), source, NOW);
    assert.deepEqual(items.map(({ time }) => time), [NOW]);
    assert.throws(() => parseFeed("<html><body>Blocked</body></html>", source), /empty feed/);
  });
});

describe("news ranking", () => {
  it("merges one story from several outlets, and prefers the publisher's own link", () => {
    const clusters = rankItems([
      item({ title: "NASA Artemis crew completes lunar orbit rehearsal", url: "https://news.google.com/rss/articles/a", domain: "reuters.com", isRedirect: true, weight: 1.15 }),
      item({ title: "NASA Artemis crew completes lunar orbit rehearsal ahead of launch", url: "https://www.npr.org/artemis", domain: "npr.org", weight: 1 }),
      item({ title: "NASA Artemis crew completes lunar orbit rehearsal ahead of launch", url: "https://www.npr.org/artemis/#top", domain: "npr.org", weight: 1 }),
    ], { now: NOW });
    assert.equal(clusters.length, 1);
    const story = toStory(clusters[0]);
    assert.deepEqual([story.url, story.domain, story.sourceCount], ["https://www.npr.org/artemis", "npr.org", 2]);
    assert.ok(Number.isSafeInteger(story.id) && story.id < 0);
  });

  it("puts fresh, widely covered stories first and old ones last", () => {
    const titles = rankItems([
      item({ title: "Old software release from days ago", url: "https://old.example/1", domain: "old.example", time: NOW - 72 * HOUR }),
      item({ title: "Local garden club wins regional award", url: "https://c.example/1", domain: "c.example" }),
      item({ title: "Central bank announces surprise interest rate cut", url: "https://a.example/2", feedRank: 3 }),
      item({ title: "Surprise interest rate cut announced by central bank", url: "https://b.example/2", domain: "b.example", feedRank: 3 }),
    ], { now: NOW }).map(({ lead }) => lead.title);
    assert.match(titles[0], /rate cut/i);
    assert.match(titles.at(-1), /^Old software/);
  });

  it("limits how many of the first stories come from one publisher", () => {
    const flood = Array.from({ length: 10 }, (_, index) => item({ title: `Flood ${WORDS[index % 8]}${index}`, url: `https://flood.example/${index}`, domain: "flood.example", weight: 1.2 }));
    const others = Array.from({ length: 6 }, (_, index) => item({ title: `Other ${WORDS[index]}x`, url: `https://o${index}.example/`, domain: `o${index}.example`, feedRank: 5 }));
    const domains = rankItems([...flood, ...others], { now: NOW, limit: 12, maxPerDomain: 3 }).map(({ lead }) => lead.domain);
    assert.equal(domains.slice(0, 9).filter((domain) => domain === "flood.example").length, 3);
    assert.equal(domains.length, 12);
    assert.notEqual(domains[2], "flood.example");
  });
});

describe("news source", () => {
  it("shares feeds between categories and concurrent readers, and reuses a category for five minutes", async () => {
    let now = NOW;
    Date.now = () => now;
    const requests = mockFeeds();
    const news = createNewsSource();
    const [first, second] = await Promise.all([news.getCategory("top"), news.getCategory("top")]);
    assert.equal(first, second);
    await news.getCategory("world");
    assert.equal(new Set(requests).size, requests.length);
    const loaded = requests.length;
    now += NEWS_LIMITS.reuseMs - 1;
    await news.getCategory("top");
    assert.equal(requests.length, loaded);
    await news.getCategory("top", { fresh: true });
    assert.equal(requests.length, loaded + NEWS_SOURCES.top.length);
  });

  it("covers a failing source with its last copy for an hour, then reports a partial category", async () => {
    let now = NOW;
    let failing = false;
    Date.now = () => now;
    mockFeeds((url) => (failing && url.includes("npr.org") ? new Response("", { status: 429 }) : undefined));
    const news = createNewsSource();
    const hasNpr = ({ stories }) => stories.some(({ url }) => url.includes("npr"));
    assert.ok(hasNpr(await news.getCategory("top")));
    failing = true;
    now += 30 * 60_000;
    let snapshot = await news.getCategory("top");
    assert.ok(hasNpr(snapshot));
    assert.equal(snapshot.partial, false);
    now += 31 * 60_000;
    snapshot = await news.getCategory("top");
    assert.equal(hasNpr(snapshot), false);
    assert.equal(snapshot.partial, true);
    assert.ok(snapshot.stories.length > 0);
  });

  it("tries a rate-limited source once more", async () => {
    let refusals = 0;
    const requests = mockFeeds((url) => (url.startsWith("https://news.google.com") && (refusals += 1) === 1 ? new Response("", { status: 429 }) : undefined));
    assert.equal((await createNewsSource().getCategory("top")).partial, false);
    assert.equal(requests.length, NEWS_SOURCES.top.length + 1);
  });

  it("stops reading an oversized feed", async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    mockFeeds((url) => (url.includes("npr.org") ? new Response(new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(chunk); } })) : undefined));
    assert.equal((await createNewsSource().getCategory("top")).partial, true);
    assert.ok(sent <= 7, `${sent} MB read`);
  });
});

describe("GET /api/stories?feed=news-…", () => {
  it("serves every category in pages the CDN can cache", async () => {
    mockFeeds();
    const handler = loadHandler();
    for (const category of NEWS_CATEGORIES) {
      const first = await get(handler, { feed: `news-${category}`, offset: "0", limit: "12" });
      assert.equal(first.statusCode, 200);
      assert.equal(first.body.stories.length, 12);
      assert.match(first.headers["vercel-cdn-cache-control"], /max-age=20/);
      const rest = await get(handler, { feed: `news-${category}`, offset: String(first.body.nextOffset), limit: "30" });
      const ids = [...first.body.stories, ...rest.body.stories].map(({ id }) => id);
      assert.equal(new Set(ids).size, rest.body.total);
      assert.equal(rest.body.hasMore, false);
      assert.deepEqual(Object.keys(first.body.stories[0]).sort(), ["domain", "id", "sourceCount", "time", "title", "url"]);
    }
    for (const extra of [{ fresh: "1" }, { x: "1" }, { offset: "1" }, { limit: "13" }]) {
      const res = await get(handler, { feed: "news-top", offset: "0", limit: "12", ...extra });
      assert.equal(res.headers["cache-control"], "no-store", JSON.stringify(extra));
    }
  });

  it("keeps partial results out of the CDN, and fails when every source does", async () => {
    mockFeeds((url) => (url.includes("npr.org") ? new Response("", { status: 500 }) : undefined));
    const partial = await get(loadHandler(), { feed: "news-top", offset: "0", limit: "12" });
    assert.equal(partial.statusCode, 200);
    assert.equal(partial.headers["cache-control"], "no-store");
    mockFeeds(() => new Response("", { status: 500 }));
    const failed = await get(loadHandler(), { feed: "news-top", offset: "0", limit: "12" });
    assert.deepEqual([failed.statusCode, failed.body.error], [502, "News is unavailable."]);
    global.fetch = async () => { throw new DOMException("Timed out", "TimeoutError"); };
    assert.equal((await get(loadHandler(), { feed: "news-top", offset: "0", limit: "12" })).statusCode, 504);
  });

  it("searches loaded headlines, then Google News, without blocked publishers", async () => {
    const requests = mockFeeds((url) => (url.includes("/rss/search?") ? rss([
      { title: "Zebra crossing repainted overnight - Reuters", link: "https://news.google.com/rss/articles/z1", source: ["Reuters", "https://www.reuters.com"] },
      { title: "Zebra foal born at zoo - BBC", link: "https://news.google.com/rss/articles/z2", source: ["BBC", "https://www.bbc.com"] },
    ]) : undefined));
    const handler = loadHandler();
    const search = (q) => get(handler, { feed: "news-search", q, offset: "0", limit: "12" });
    const zebra = await search("  Zebra ");
    assert.deepEqual(zebra.body.stories.map(({ domain }) => domain), ["reuters.com"]);
    assert.equal(zebra.headers["cache-control"], "no-store");
    const searches = () => requests.filter((url) => url.includes("/rss/search?")).length;
    assert.equal(searches(), 1);
    await search("zebra");
    assert.equal(searches(), 1);
    const harbor = await search("harbor0");
    assert.equal(harbor.body.stories.length, 12);
    assert.equal(harbor.body.hasMore, true);
    assert.equal(searches(), 1);
    assert.equal((await search(" ")).body.total, 0);
  });

  it("matches short search terms as whole words", async () => {
    mockFeeds((url) => (url.includes("/rss/search?") ? rss([{ title: "Unrelated filler headline", link: "https://f.example/1" }])
      : url.includes("RSSUSnews") ? rss([{ title: "Senator said rain delayed vote", link: "https://www.wsj.com/us/1" }, { title: "How AI changed farming", link: "https://www.wsj.com/us/2" }])
        : undefined));
    const { body } = await get(loadHandler(), { feed: "news-search", q: "ai", offset: "0", limit: "12" });
    assert.deepEqual(body.stories.map(({ title }) => title), ["How AI changed farming", "Unrelated filler headline"]);
  });

  it("limits how often one client can search", async () => {
    mockFeeds();
    const handler = loadHandler();
    let res;
    for (let count = 0; count < 31; count += 1) res = await get(handler, { feed: "news-search", q: "harbor0" });
    assert.equal(res.statusCode, 429);
    assert.equal(res.headers["retry-after"], "60");
  });
});
