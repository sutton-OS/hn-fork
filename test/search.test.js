const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { parseSearch, searchUrl } = require("../lib/search-api");

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

const NOW = 1_700_000_000;
const hit = (id, over = {}) => ({
  objectID: String(id), title: `Story ${id}`, url: `https://example.com/${id}`, points: 120, num_comments: 45, created_at_i: NOW - 100, ...over,
});

function loadHandler() {
  for (const file of ["../lib/search-api", "../api/stories"]) delete require.cache[require.resolve(file)];
  return require("../api/stories");
}

async function get(handler, query = {}, { method = "GET", headers = {} } = {}) {
  const res = {
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    send(body) { this.body = JSON.parse(body); },
  };
  await handler({ method, query: { feed: "search", ...query }, headers, socket: { remoteAddress: "127.0.0.1" } }, res);
  return res;
}

function algolia(hits, extra = {}) {
  const urls = [];
  global.fetch = async (url) => {
    urls.push(new URL(url));
    return { ok: true, json: async () => ({ hits, nbHits: hits.length, ...extra }) };
  };
  return urls;
}

describe("search options", () => {
  it("reads the query and filters, and ignores anything unrecognized", () => {
    const search = parseSearch({ q: "  rust \n lang ", range: "week", sort: "date", points: "50", comments: "10" }, NOW);
    assert.deepEqual(search, { q: "rust lang", byDate: true, from: NOW - 7 * 86400, to: null, minPoints: 50, minComments: 10 });
    const bad = parseSearch({ q: "x", range: "forever", sort: "random", points: "-5", comments: "abc" }, NOW);
    assert.deepEqual(bad, { q: "x", byDate: false, from: null, to: null, minPoints: 0, minComments: 0 });
  });

  it("includes the whole last day of a custom range", () => {
    const search = parseSearch({ q: "x", range: "custom", from: "2020-01-01", to: "2020-01-31" }, NOW);
    assert.equal(search.from, Date.UTC(2020, 0, 1) / 1000);
    assert.equal(search.to, Date.UTC(2020, 0, 31) / 1000 + 86399);
  });

  it("rejects impossible dates and leaves that side open", () => {
    const search = parseSearch({ q: "x", range: "custom", from: "2020-02-30", to: "tomorrow" }, NOW);
    assert.equal(search.from, null);
    assert.equal(search.to, null);
  });

  it("asks for stories only, leaving out Show HN and Ask HN", () => {
    const url = new URL(searchUrl(parseSearch({ q: "go", points: "100", range: "week" }, NOW), 12, 30));
    assert.equal(url.pathname, "/api/v1/search");
    assert.equal(url.searchParams.get("tags"), "story,-show_hn,-ask_hn");
    assert.equal(url.searchParams.get("query"), "go");
    assert.equal(url.searchParams.get("offset"), "12");
    assert.equal(url.searchParams.get("length"), "30");
    assert.equal(url.searchParams.get("numericFilters"), `created_at_i>=${NOW - 7 * 86400},points>=100`);
  });

  it("sorts by date through the date endpoint", () => {
    assert.equal(new URL(searchUrl(parseSearch({ q: "go", sort: "date" }, NOW), 0, 12)).pathname, "/api/v1/search_by_date");
  });
});

describe("GET /api/stories?feed=search", () => {
  it("returns stories in the feed's shape without calling Algolia for an empty query", async () => {
    const urls = algolia([hit(1)]);
    const res = await get(loadHandler(), { q: "   " });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.stories, []);
    assert.equal(res.body.hasMore, false);
    assert.equal(urls.length, 0);
  });

  it("normalizes hits and pages through them", async () => {
    algolia([hit(7), hit(8, { url: null }), hit(9, { title: "" })], { nbHits: 90 });
    const res = await get(loadHandler(), { q: "rust", offset: "0", limit: "12" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.deepEqual(res.body.stories.map((story) => story.id), [7, 8]);
    assert.deepEqual(res.body.stories[0], {
      id: 7, title: "Story 7", url: "https://example.com/7", domain: "example.com", points: 120, comments: 45, time: NOW - 100,
    });
    assert.equal(res.body.nextOffset, 3);
    assert.equal(res.body.total, 90);
    assert.equal(res.body.hasMore, true);
  });

  it("stops paging at the last result and at Algolia's limit", async () => {
    algolia([hit(1)], { nbHits: 1 });
    assert.equal((await get(loadHandler(), { q: "x" })).body.hasMore, false);
    algolia(Array.from({ length: 30 }, (_, i) => hit(i + 1)), { nbHits: 50000 });
    const last = await get(loadHandler(), { q: "x", offset: "980", limit: "30" });
    assert.equal(last.body.total, 1000);
    assert.equal(last.body.hasMore, false);
  });

  it("reports a failing or malformed upstream", async () => {
    global.fetch = async () => ({ ok: false, status: 500 });
    assert.equal((await get(loadHandler(), { q: "x" })).statusCode, 502);
    global.fetch = async () => ({ ok: true, json: async () => ({ nope: true }) });
    assert.equal((await get(loadHandler(), { q: "x" })).statusCode, 502);
  });

  it("limits how often one client can search", async () => {
    algolia([hit(1)]);
    const handler = loadHandler();
    let last;
    for (let i = 0; i < 31; i += 1) last = await get(handler, { q: "x" });
    assert.equal(last.statusCode, 429);
    assert.equal(last.headers["retry-after"], "60");
  });

  it("only accepts GET", async () => {
    assert.equal((await get(loadHandler(), { q: "x" }, { method: "POST" })).statusCode, 405);
  });
});
