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

function pagedAlgolia(hits) {
  const requests = [];
  global.fetch = async (url, { signal }) => {
    const params = new URL(url).searchParams;
    const offset = Number(params.get("offset"));
    const limit = Number(params.get("length"));
    requests.push({ offset, limit, signal });
    return { ok: true, json: async () => ({ hits: hits.slice(offset, offset + limit), nbHits: hits.length }) };
  };
  return requests;
}

describe("search options", () => {
  it("reads the query and filters, and ignores anything unrecognized", () => {
    const search = parseSearch({ q: "  rust \n lang ", range: "week", sort: "date", points: "50", comments: "10" }, NOW);
    assert.deepEqual(search, { q: "rust lang", byDate: true, from: NOW - 7 * 86400, before: null, minPoints: 50, minComments: 10 });
    const bad = parseSearch({ q: "x", range: "forever", sort: "random", points: "-5", comments: "abc" }, NOW);
    assert.deepEqual(bad, { q: "x", byDate: false, from: null, before: null, minPoints: 0, minComments: 0 });
  });

  it("includes the whole last day when an older client sends dates in UTC", () => {
    const search = parseSearch({ q: "x", range: "custom", from: "2020-01-01", to: "2020-01-31" }, NOW);
    assert.equal(search.from, Date.UTC(2020, 0, 1) / 1000);
    assert.equal(search.before, Date.UTC(2020, 1, 1) / 1000);
  });

  it("rejects impossible dates and leaves that side open", () => {
    const search = parseSearch({ q: "x", range: "custom", from: "2020-02-30", to: "tomorrow" }, NOW);
    assert.equal(search.from, null);
    assert.equal(search.before, null);
  });

  it("uses the client's local bounds, including an open end and epoch timestamps", () => {
    const search = parseSearch({ q: "x", range: "custom", from: "1970-01-01", to: "1970-01-01", fromTs: "-3600", beforeTs: "82800" }, NOW);
    const url = new URL(searchUrl(search, 12, 30));
    assert.equal(url.searchParams.get("numericFilters"), "created_at_i>=-3600,created_at_i<82800");
    const beforeOnly = parseSearch({ q: "x", range: "custom", beforeTs: "0" }, NOW);
    assert.equal(beforeOnly.from, null);
    assert.equal(beforeOnly.before, 0);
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

  it("excludes untagged Ask HN and Show HN titles while keeping ordinary mentions", async () => {
    algolia([
      hit(1, { title: "Ask HN: What works?" }),
      hit(2, { title: "  show hn: An example" }),
      hit(3, { title: "A history of Ask HN and Show HN" }),
    ]);
    const res = await get(loadHandler(), { q: "HN" });
    assert.deepEqual(res.body.stories.map(story => story.id), [3]);
    assert.equal(res.body.nextOffset, 3);
  });

  it("looks past an excluded page and resumes at the first unused hit", async () => {
    const excluded = Array.from({ length: 25 }, (_, id) => hit(id + 1, { title: "Ask HN: Example" }));
    const requests = pagedAlgolia([...excluded, hit(26), hit(27), hit(28)]);
    const handler = loadHandler();
    const first = await get(handler, { q: "example", limit: "2" });
    assert.deepEqual(first.body.stories.map(story => story.id), [26, 27]);
    assert.equal(first.body.nextOffset, 27);
    assert.equal(first.body.hasMore, true);
    assert.deepEqual(requests.map(request => request.offset), [0, 2]);
    assert.equal(requests[0].signal, requests[1].signal);
    const next = await get(handler, { q: "example", offset: String(first.body.nextOffset), limit: "2" });
    assert.deepEqual(next.body.stories.map(story => story.id), [28]);
    assert.equal(next.body.hasMore, false);
  });

  it("advances past fully excluded batches up to the search cap", async () => {
    const excluded = Array.from({ length: 1000 }, (_, id) => hit(id + 1, { title: "Show HN: Example" }));
    const requests = pagedAlgolia([...excluded, hit(1001)]);
    const handler = loadHandler();
    let offset = 0;
    for (let page = 0; page < 4 && offset < 1000; page += 1) {
      const res = await get(handler, { q: "example", offset: String(offset), limit: "12" });
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.body.stories, []);
      assert.ok(res.body.nextOffset > offset);
      offset = res.body.nextOffset;
      assert.equal(res.body.hasMore, offset < 1000);
    }
    assert.equal(offset, 1000);
    assert.equal(requests.at(-1).offset + requests.at(-1).limit, 1000);
  });

  it("rejects reversed or invalid bounds before calling Algolia", async () => {
    const urls = algolia([hit(1)]);
    const handler = loadHandler();
    for (const bounds of [
      { fromTs: "3", beforeTs: "2" },
      { fromTs: "5", beforeTs: "5" },
      { fromTs: "" },
      { beforeTs: "0.5" },
      { fromTs: "8640000000001" },
      { from: "2020-02-02", to: "2020-02-01" },
    ]) {
      const res = await get(handler, { q: "x", range: "custom", ...bounds });
      assert.equal(res.statusCode, 400);
      assert.equal(res.headers["cache-control"], "no-store");
    }
    assert.deepEqual(urls, []);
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
