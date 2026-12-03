const { sendJSON, getQueryString, parsePositiveInt, parseNonNegativeInt, fetchJSON, normalizeListItem, UPSTREAM } = require("./hn");

const ALGOLIA_BASE_URL = "https://hn.algolia.com/api/v1";
const SEARCH_FEED_NAME = "search";
const RANGE_SECONDS = { day: 86400, week: 7 * 86400, month: 30 * 86400, year: 365 * 86400 };
const MAX_QUERY_LENGTH = 200;
/** Algolia stops paging past this many hits. */
const MAX_HITS = 1000;
const MAX_FILTER_COUNT = 100000;
const RATE_LIMIT = { perMinute: 30, maxClients: 10000 };

const clients = new Map();
function withinLimit(ip, now = Date.now()) {
  let entry = clients.get(ip);
  if (!entry || entry.until <= now) {
    // Entries are ordered by window start, so expired ones sit at the front.
    for (const [key, value] of clients) {
      if (value.until > now) break;
      clients.delete(key);
    }
    if (clients.size >= RATE_LIMIT.maxClients) return false;
    entry = { count: 0, until: now + 60000 };
    clients.set(ip, entry);
  }
  return ++entry.count <= RATE_LIMIT.perMinute;
}

/** Midnight UTC at the start of a YYYY-MM-DD date, or null when it is not a real date. */
function parseDay(raw) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const ms = Date.parse(`${raw}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== raw ? null : Math.floor(ms / 1000);
}

/** Reads the search options from a query string. Anything unrecognized falls back to the default. */
function parseSearch(query = {}, now = Math.floor(Date.now() / 1000)) {
  const q = getQueryString(query.q).replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
  const range = getQueryString(query.range);
  let from = null;
  let to = null;
  if (Object.hasOwn(RANGE_SECONDS, range)) {
    from = now - RANGE_SECONDS[range];
  } else if (range === "custom") {
    from = parseDay(getQueryString(query.from));
    const end = parseDay(getQueryString(query.to));
    // The last day counts in full.
    to = end === null ? null : end + 86399;
  }
  return {
    q,
    byDate: getQueryString(query.sort) === "date",
    from,
    to,
    minPoints: Math.min(parseNonNegativeInt(getQueryString(query.points), 0), MAX_FILTER_COUNT),
    minComments: Math.min(parseNonNegativeInt(getQueryString(query.comments), 0), MAX_FILTER_COUNT),
  };
}

/** The Algolia request for one page. Show HN and Ask HN are left out, and so are comments. */
function searchUrl(search, offset, limit) {
  const filters = [];
  if (search.from !== null) filters.push(`created_at_i>=${search.from}`);
  if (search.to !== null) filters.push(`created_at_i<=${search.to}`);
  if (search.minPoints) filters.push(`points>=${search.minPoints}`);
  if (search.minComments) filters.push(`num_comments>=${search.minComments}`);
  const params = new URLSearchParams({
    query: search.q,
    tags: "story,-show_hn,-ask_hn",
    offset: String(offset),
    length: String(limit),
    attributesToRetrieve: "title,url,points,num_comments,created_at_i",
    attributesToHighlight: "",
    attributesToSnippet: "",
  });
  if (filters.length) params.set("numericFilters", filters.join(","));
  return `${ALGOLIA_BASE_URL}/${search.byDate ? "search_by_date" : "search"}?${params}`;
}

function storyFromHit(hit) {
  const id = Number(hit?.objectID);
  if (!Number.isInteger(id) || id <= 0 || typeof hit.title !== "string" || !hit.title) return null;
  return normalizeListItem({
    id,
    type: "story",
    title: hit.title,
    url: hit.url,
    score: hit.points,
    descendants: hit.num_comments,
    time: hit.created_at_i,
  });
}

function emptyPage(offset, limit) {
  return { feed: SEARCH_FEED_NAME, stories: [], offset, limit, nextOffset: offset, total: 0, hasMore: false };
}

/** Serves /api/stories?feed=search, which checks the method. */
async function sendSearchStories(req, res) {
  const offset = Math.min(parseNonNegativeInt(getQueryString(req.query?.offset), 0), MAX_HITS);
  const limit = Math.min(
    parsePositiveInt(getQueryString(req.query?.limit), UPSTREAM.storiesDefaultLimit),
    UPSTREAM.storiesMaxLimit,
    Math.max(0, MAX_HITS - offset),
  );
  const search = parseSearch(req.query);

  if (!search.q || limit === 0) {
    sendJSON(res, 200, emptyPage(offset, limit));
    return;
  }

  const forwarded = process.env.VERCEL && (req.headers?.["x-vercel-forwarded-for"] || req.headers?.["x-forwarded-for"]);
  if (!withinLimit(forwarded || req.socket?.remoteAddress || "local")) {
    res.setHeader("retry-after", "60");
    sendJSON(res, 429, { error: "Too many searches. Try again in a minute." });
    return;
  }

  try {
    const data = await fetchJSON(searchUrl(search, offset, limit), {
      signal: AbortSignal.timeout(UPSTREAM.storiesTimeoutMs),
      userAgent: "hnx-search/1.0",
    });
    if (!Array.isArray(data?.hits)) {
      sendJSON(res, 502, { error: "Search returned an invalid response." });
      return;
    }
    const total = Math.min(Number.isFinite(data.nbHits) ? data.nbHits : 0, MAX_HITS);
    const nextOffset = offset + data.hits.length;
    sendJSON(res, 200, {
      feed: SEARCH_FEED_NAME,
      stories: data.hits.map(storyFromHit).filter(Boolean),
      offset,
      limit,
      nextOffset,
      total,
      hasMore: data.hits.length > 0 && nextOffset < total,
    });
  } catch (error) {
    const timeout = ["TimeoutError", "AbortError"].includes(error?.name);
    sendJSON(res, timeout ? 504 : 502, { error: timeout ? "Search timed out." : "Search is unavailable." });
  }
}

module.exports = { SEARCH_FEED_NAME, parseSearch, searchUrl, sendSearchStories };
