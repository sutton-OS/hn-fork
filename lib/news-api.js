const { sendJSON, getQueryString, parsePositiveInt, parseNonNegativeInt, UPSTREAM } = require("./hn");
const { NEWS_CATEGORIES, createNewsSource } = require("./news");
const { MAX_QUERY_LENGTH, allowSearch } = require("./search-api");

const NEWS_FEEDS = new Map(NEWS_CATEGORIES.map((category) => [`news-${category}`, category]));
const NEWS_SEARCH_FEED = "news-search";
const news = createNewsSource();

const isNewsFeed = (feed) => feed === NEWS_SEARCH_FEED || NEWS_FEEDS.has(feed);

/** Cache only the URLs the app requests, so other query strings cannot inflate the cache. */
function isStandardPage(query = {}) {
  const { storiesInitialLimit: first, storiesDefaultLimit: rest } = UPSTREAM;
  if (!Object.keys(query).every((key) => ["feed", "offset", "limit"].includes(key)) || !NEWS_FEEDS.has(query.feed)) return false;
  if (query.offset === "0") return query.limit === String(first);
  const offset = Number(query.offset);
  return String(offset) === query.offset && query.limit === String(rest) &&
    offset >= first && offset <= 99 && (offset - first) % rest === 0;
}

/** Serves /api/stories?feed=news-…, which checks the method. */
async function sendNewsStories(req, res) {
  const feed = getQueryString(req.query?.feed);
  const offset = parseNonNegativeInt(getQueryString(req.query?.offset), 0);
  const limit = Math.min(
    parsePositiveInt(getQueryString(req.query?.limit), UPSTREAM.storiesDefaultLimit),
    UPSTREAM.storiesMaxLimit,
  );
  const sendPage = (stories, options) => {
    const page = stories.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    sendJSON(res, 200, {
      feed,
      stories: page,
      offset,
      limit,
      nextOffset,
      total: stories.length,
      hasMore: nextOffset < stories.length,
    }, options);
  };

  try {
    if (feed === NEWS_SEARCH_FEED) {
      const query = getQueryString(req.query?.q).replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
      if (!query) sendPage([]);
      else if (allowSearch(req, res)) sendPage(await news.search(query));
      return;
    }
    const { stories, partial } = await news.getCategory(NEWS_FEEDS.get(feed), {
      fresh: getQueryString(req.query?.fresh) === "1",
    });
    sendPage(stories, { cacheFeed: !partial && isStandardPage(req.query) });
  } catch (error) {
    const timeout = ["TimeoutError", "AbortError"].includes(error?.name);
    const subject = feed === NEWS_SEARCH_FEED ? "News search" : "News";
    sendJSON(res, timeout ? 504 : 502, { error: timeout ? `${subject} timed out.` : `${subject} is unavailable.` });
  }
}

module.exports = { isNewsFeed, sendNewsStories };
