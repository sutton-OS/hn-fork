const { createHash } = require("node:crypto");
const { XMLParser } = require("fast-xml-parser");

const USER_AGENT = "hnx-news/1.0";
const WSJ = "https://feeds.content.dowjones.io/public/rss";
const googleNews = (path = "") => `https://news.google.com/rss${path}?hl=en-US&gl=US&ceid=US:en`;
const googleTopic = (topic) => googleNews(`/headlines/section/topic/${topic}`);
const LOBSTERS_URL = "https://lobste.rs/hottest.json";

/** Publishers put their lead stories first, so an item's position in its feed counts toward its rank. */
const NEWS_SOURCES = {
  top: [
    { name: "Google News", url: googleNews(), weight: 1.15, limit: 25 },
    { name: "WSJ", url: `${WSJ}/RSSUSnews`, weight: 1.1, limit: 18 },
    { name: "WSJ", url: `${WSJ}/RSSWorldNews`, weight: 1.1, limit: 18 },
    { name: "NPR", url: "https://feeds.npr.org/1001/rss.xml", weight: 1.05, limit: 18 },
    { name: "The Guardian", url: "https://www.theguardian.com/world/rss", weight: 1, limit: 18 },
    { name: "NYT", url: "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml", weight: 1, limit: 18 },
  ],
  tech: [
    { name: "Lobsters", url: LOBSTERS_URL, weight: 1, limit: 15 },
    { name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index", weight: 1.05, limit: 18 },
    { name: "WSJ", url: `${WSJ}/RSSWSJD`, weight: 1.05, limit: 18 },
    { name: "The Verge", url: "https://www.theverge.com/rss/index.xml", weight: 1, limit: 18 },
    { name: "TechCrunch", url: "https://techcrunch.com/feed/", weight: 1, limit: 18 },
    { name: "MIT Technology Review", url: "https://www.technologyreview.com/feed/", weight: 1, limit: 15 },
    { name: "Google News", url: googleTopic("TECHNOLOGY"), weight: 0.95, limit: 20 },
  ],
  world: [
    { name: "WSJ", url: `${WSJ}/RSSWorldNews`, weight: 1.1, limit: 20 },
    { name: "The Guardian", url: "https://www.theguardian.com/world/rss", weight: 1.1, limit: 20 },
    { name: "NPR", url: "https://feeds.npr.org/1004/rss.xml", weight: 1.05, limit: 18 },
    { name: "Al Jazeera", url: "https://www.aljazeera.com/xml/rss/all.xml", weight: 1, limit: 18 },
    { name: "Google News", url: googleTopic("WORLD"), weight: 1.05, limit: 22 },
  ],
  business: [
    { name: "WSJ", url: `${WSJ}/WSJcomUSBusiness`, weight: 1.1, limit: 20 },
    { name: "WSJ", url: `${WSJ}/RSSMarketsMain`, weight: 1.1, limit: 18 },
    { name: "CNBC", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114", weight: 1.1, limit: 20 },
    { name: "The Guardian", url: "https://www.theguardian.com/uk/business/rss", weight: 1.05, limit: 18 },
    { name: "NPR", url: "https://feeds.npr.org/1006/rss.xml", weight: 1.05, limit: 18 },
    { name: "MarketWatch", url: "https://feeds.content.dowjones.io/public/rss/mw_topstories", weight: 1, limit: 18 },
    { name: "Google News", url: googleTopic("BUSINESS"), weight: 1.05, limit: 22 },
  ],
  science: [
    { name: "Quanta Magazine", url: "https://www.quantamagazine.org/feed/", weight: 1.1, limit: 15 },
    { name: "ScienceDaily", url: "https://www.sciencedaily.com/rss/top/science.xml", weight: 1.1, limit: 18 },
    { name: "Phys.org", url: "https://phys.org/rss-feed/", weight: 1, limit: 18 },
    { name: "NASA", url: "https://www.nasa.gov/rss/dyn/breaking_news.rss", weight: 1, limit: 15 },
    { name: "Google News", url: googleTopic("SCIENCE"), weight: 1.05, limit: 20 },
  ],
};
const NEWS_CATEGORIES = Object.keys(NEWS_SOURCES);

const NEWS_LIMITS = {
  timeoutMs: 5500,
  /** Google News turns away some requests at random. One more try often works. */
  retryDelayMs: 300,
  maxBytes: 4 * 1024 * 1024,
  /** Stories kept from one feed before each category applies its own limit. */
  perSource: 25,
  perCategory: 40,
  perSearch: 40,
  /** Search also asks Google News when the loaded categories hold fewer matches than this. */
  searchEnough: 12,
  maxAgeMs: 7 * 24 * 3_600_000,
  reuseMs: 5 * 60_000,
  /** Used for a pull to refresh, and for a category with a source missing. */
  freshReuseMs: 60_000,
  /** How long one source's last good copy may stand in for a failed request. */
  fallbackMs: 60 * 60_000,
  searchReuseMs: 2 * 60_000,
  maxSearches: 200,
};

/** Aggregators can carry these publishers, so leaving out their feeds is not enough. HN has its own tabs. */
const BLOCKED_DOMAINS = ["bbc.com", "bbc.co.uk", "bbci.co.uk", "news.ycombinator.com"];
const BLOCKED_PUBLISHER = /^(?:BBC\b|Hacker News$)/i;

/** The WSJ news feeds also carry opinion, lifestyle, and shopping pages. */
const WSJ_EXCLUDED_PATHS = new Set(["opinion", "buyside", "lifestyle", "style", "arts-culture"]);

const TRACKING_PARAMS = new Set([
  "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "ref", "ref_src", "ref_url", "ocid", "taid", "cmp",
  "ns_mchannel", "ns_campaign", "ns_source", "ns_linkname", "ns_fee", "at_medium", "at_campaign", "smid",
]);

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·",
};

const STOP_WORDS = new Set((
  "the and for are but not you all can her was one our out day get has him his how man new now old see two who boy " +
  "did its let put say she too use with from that this have will your into over more than what when where which while " +
  "about after could first would their there being says said also just like make news report reports live updates update " +
  "video watch"
).split(" "));

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  parseAttributeValue: false,
  // Entities are decoded below, after CDATA is unwrapped, because titles can be escaped twice.
  processEntities: false,
});

const toArray = (value) => (Array.isArray(value) ? value : value ? [value] : []);

function toText(value) {
  if (typeof value === "string") return value;
  return typeof value?.["#text"] === "string" ? value["#text"] : "";
}

function decodeOnce(value) {
  const character = (match, code) =>
    code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match;
  return value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (match, hex, decimal, name) => {
    if (name) return Object.hasOwn(NAMED_ENTITIES, name.toLowerCase()) ? NAMED_ENTITIES[name.toLowerCase()] : match;
    return character(match, hex ? parseInt(hex, 16) : Number(decimal));
  });
}

/** Plain text from a feed field that may hold escaped or double-escaped HTML. */
function decodeText(value) {
  return decodeOnce(decodeOnce(String(value ?? "")))
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Google News ends every headline with its publisher. */
function cleanTitle(raw, publisher = "") {
  const title = decodeText(raw);
  if (!publisher || title.slice(-publisher.length).toLowerCase() !== publisher.toLowerCase()) return title;
  const headline = title.slice(0, -publisher.length).match(/^(.*\S) [-–—|] $/)?.[1];
  return headline?.length >= 12 ? headline : title;
}

function parseHttpUrl(raw) {
  try {
    const url = new URL(String(raw).trim());
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

const domainOf = (url) => url.hostname.toLowerCase().replace(/^www\./, "");
const isWithin = (domain, parent) => domain === parent || domain.endsWith(`.${parent}`);

/** An article link without tracking parameters, or null for pages left out of the feed. */
function articleURL(raw) {
  const url = parseHttpUrl(raw);
  if (!url) return null;
  if (isWithin(domainOf(url), "wsj.com")) {
    const section = url.pathname.split("/")[1].toLowerCase();
    if (!section || WSJ_EXCLUDED_PATHS.has(section)) return null;
    url.search = "";
    url.hash = "";
    return url;
  }
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_") || TRACKING_PARAMS.has(key.toLowerCase())) url.searchParams.delete(key);
  }
  return url;
}

/** The same for links to one article that differ only in form. */
function urlKey(url) {
  const key = new URL(url);
  key.hash = "";
  key.searchParams.sort();
  return `${domainOf(key)}${key.pathname.replace(/\/+$/, "")}${key.search}`;
}

/** Negative, so a news story can never be taken for a Hacker News item. */
function storyId(key) {
  return -(createHash("sha256").update(key).digest().readUIntBE(0, 6) + 1);
}

function isBlocked({ url, domain, source }) {
  const domains = [domain, domainOf(new URL(url))];
  return BLOCKED_PUBLISHER.test(source) ||
    domains.some((value) => BLOCKED_DOMAINS.some((blocked) => isWithin(value, blocked)));
}

function createItem({ title, link, source, sourceUrl, published, feedRank, ...rest }, now) {
  const url = articleURL(link);
  const time = Date.parse(published);
  if (!url || !Number.isFinite(time)) return null;
  const linkDomain = domainOf(url);
  const publisherUrl = parseHttpUrl(sourceUrl);
  const item = {
    title: cleanTitle(title, source),
    url: url.href,
    // Google News links are redirects. The publisher is named beside them.
    domain: publisherUrl ? domainOf(publisherUrl) : linkDomain,
    source,
    // A scheduled date must not pin a story to the top.
    time: Math.min(time, now),
    isRedirect: linkDomain === "news.google.com",
    feedRank,
    ...rest,
  };
  // A redirect hides the path that marks WSJ opinion pages, but their headlines say so.
  if (item.isRedirect && isWithin(item.domain, "wsj.com") && /^Opinion\s*\|/i.test(item.title)) return null;
  return item.title.length >= 4 && !isBlocked(item) ? item : null;
}

function atomLink(field) {
  const links = toArray(field);
  const link = links.find((entry) => typeof entry === "string" || [undefined, "alternate"].includes(entry["@_rel"])) ?? links[0];
  return typeof link === "string" ? link : link?.["@_href"] || toText(link);
}

function parseFeed(xml, { name }, now = Date.now()) {
  const parsed = xmlParser.parse(xml);
  const entries = [parsed?.rss?.channel?.item, parsed?.["rdf:RDF"]?.item, parsed?.feed?.entry].map(toArray).find((list) => list.length);
  if (!entries) throw new Error(`${name} returned an empty feed.`);
  const items = [];
  for (const entry of entries) {
    if (items.length === NEWS_LIMITS.perSource) break;
    const item = createItem({
      title: toText(entry.title),
      link: decodeText(atomLink(entry.link) || toText(entry.guid)),
      source: decodeText(toText(entry.source)) || name,
      sourceUrl: entry.source?.["@_url"],
      published: toText(entry.pubDate || entry.published || entry.updated || entry["dc:date"]),
      feedRank: items.length,
    }, now);
    if (item) items.push(item);
  }
  return items;
}

function parseLobsters(text, now = Date.now()) {
  const entries = JSON.parse(text);
  if (!Array.isArray(entries)) throw new Error("Lobsters returned an invalid list.");
  const items = [];
  for (const entry of entries) {
    if (items.length === NEWS_LIMITS.perSource) break;
    // Text posts have no link of their own.
    const item = entry?.url && createItem({
      title: entry.title,
      link: entry.url,
      source: "Lobsters",
      published: entry.created_at,
      feedRank: items.length,
      score: Number.isFinite(entry.score) ? entry.score : 0,
      comments: Number.isInteger(entry.comment_count) ? entry.comment_count : 0,
      commentsUrl: parseHttpUrl(entry.comments_url)?.href,
    }, now);
    if (item) items.push(item);
  }
  return items;
}

async function readLimited(response, name) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > NEWS_LIMITS.maxBytes) throw new Error(`${name} returned an oversized feed.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchSource(source) {
  const options = {
    signal: AbortSignal.timeout(NEWS_LIMITS.timeoutMs),
    headers: {
      "user-agent": USER_AGENT,
      accept: source.url === LOBSTERS_URL ? "application/json"
        : "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
    },
  };
  let response = await fetch(source.url, options);
  if (response.status === 429) {
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, NEWS_LIMITS.retryDelayMs));
    response = await fetch(source.url, options);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${source.name} request failed (${response.status}).`);
  }
  const text = await readLimited(response, source.name);
  return source.url === LOBSTERS_URL ? parseLobsters(text) : parseFeed(text, source);
}

function titleTokens(title) {
  return new Set(title.toLowerCase().replace(/['’]s\b/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token)));
}

/** Two outlets covering one event share most of the distinctive words in their headlines. */
function isSameEvent(a, b) {
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared >= 2 && shared / (a.size + b.size - shared) >= 0.55;
}

/** Groups copies of a story, and keeps the best link: the publisher's own page, then the source with more weight. */
function clusterItems(items) {
  const byUrl = new Map();
  const clusters = [];
  for (const item of items) {
    const key = urlKey(item.url);
    const tokens = titleTokens(item.title);
    const cluster = byUrl.get(key) || clusters.find((candidate) => isSameEvent(tokens, candidate.tokens));
    if (!cluster) {
      const created = { lead: item, tokens, domains: new Set([item.domain]), time: item.time, feedRank: item.feedRank,
        maxWeight: item.weight, engagement: (item.score || 0) + (item.comments || 0), discussion: item.commentsUrl ? item : null };
      clusters.push(created);
      byUrl.set(key, created);
      continue;
    }
    byUrl.set(key, cluster);
    const { lead } = cluster;
    if (lead.isRedirect === item.isRedirect ? item.weight > lead.weight && item.title.length >= 16 : lead.isRedirect) {
      cluster.lead = item;
      cluster.tokens = tokens;
    }
    cluster.domains.add(item.domain);
    cluster.time = Math.max(cluster.time, item.time);
    cluster.feedRank = Math.min(cluster.feedRank, item.feedRank);
    cluster.maxWeight = Math.max(cluster.maxWeight, item.weight);
    cluster.engagement = Math.max(cluster.engagement, (item.score || 0) + (item.comments || 0));
    if (item.commentsUrl) cluster.discussion ??= item;
  }
  return clusters;
}

/** Rewards position in a feed, coverage by several outlets, and discussion, and lets all of them fade with age. */
function rankScore({ lead, domains, time, feedRank, maxWeight, engagement }, now) {
  const position = (12 / (feedRank + 1) ** 0.45) * maxWeight;
  const corroboration = 18 * (domains.size - 1);
  const discussion = Math.log10(engagement + 1) * 4.2 * lead.weight;
  return (position + corroboration + discussion) / (Math.max(0, now - time) / 3_600_000 + 2) ** 1.35;
}

/** Keeps one publisher from filling the first screens, and never lists three of its stories in a row. */
function spreadDomains(clusters, { limit, maxPerDomain, window = 25 }) {
  const counts = new Map();
  const selected = [];
  const deferred = [];
  for (const cluster of clusters) {
    const { domain } = cluster.lead;
    const inRow = selected.length > 1 && selected.slice(-2).every(({ lead }) => lead.domain === domain);
    if (inRow || (selected.length < window && (counts.get(domain) || 0) >= maxPerDomain)) {
      deferred.push(cluster);
      continue;
    }
    selected.push(cluster);
    counts.set(domain, (counts.get(domain) || 0) + 1);
  }
  return [...selected, ...deferred].slice(0, limit);
}

function rankItems(items, { now = Date.now(), limit = NEWS_LIMITS.perCategory, maxPerDomain = 5 } = {}) {
  const clusters = clusterItems(items);
  const recent = clusters.filter(({ time }) => now - time <= NEWS_LIMITS.maxAgeMs);
  const ranked = (recent.length >= 10 ? recent : clusters)
    .map((cluster) => ({ cluster, score: rankScore(cluster, now) }))
    .sort((a, b) => b.score - a.score)
    .map(({ cluster }) => cluster);
  return spreadDomains(ranked, { limit, maxPerDomain });
}

function toStory({ lead, domains, time, discussion }) {
  return {
    id: storyId(urlKey(lead.url)),
    title: lead.title,
    url: lead.url,
    domain: lead.domain,
    time: Math.floor(time / 1000),
    sourceCount: domains.size,
    ...(discussion && { commentsUrl: discussion.commentsUrl, comments: discussion.comments }),
  };
}

/** Whole words for short terms, so "ai" does not match "said". */
function matchesTerm(text, term) {
  return term.length > 3 ? text.includes(term) : text.split(/[^\p{L}\p{N}]+/u).includes(term);
}

function searchScore({ lead, domains, time }, query, terms, now) {
  const title = lead.title.toLowerCase();
  const publisher = `${lead.domain} ${lead.source.toLowerCase()}`;
  let score = (matchesTerm(title, query) ? 20 : 0) + (matchesTerm(publisher, query) ? 10 : 0);
  for (const term of terms) score += matchesTerm(title, term) ? 6 : matchesTerm(publisher, term) ? 3 : 0;
  if (!score) return 0;
  return score / ((Math.max(0, now - time) / 3_600_000 + 2) ** 0.4) + (domains.size > 1 ? 2 : 0);
}

/** One shared copy per warm function, so paging and concurrent readers do not refetch every publisher. */
function createNewsSource() {
  const sources = new Map();
  const categories = new Map();
  const searches = new Map();
  const loading = new Map();

  function shared(key, load) {
    if (!loading.has(key)) loading.set(key, load().finally(() => loading.delete(key)));
    return loading.get(key);
  }

  /** Several categories can read one feed. */
  async function loadSource(source, reuseMs) {
    const stored = sources.get(source.url);
    if (stored && Date.now() - stored.loadedAt < reuseMs) return stored.items;
    try {
      return await shared(source.url, async () => {
        const items = await fetchSource(source);
        sources.set(source.url, { items, loadedAt: Date.now() });
        return items;
      });
    } catch (error) {
      if (stored && Date.now() - stored.loadedAt < NEWS_LIMITS.fallbackMs) return stored.items;
      throw error;
    }
  }

  async function loadCategory(category, { fresh = false } = {}) {
    const stored = categories.get(category);
    const reuseMs = fresh || stored?.partial ? NEWS_LIMITS.freshReuseMs : NEWS_LIMITS.reuseMs;
    if (stored && Date.now() - stored.loadedAt < reuseMs) return stored;
    return shared(category, async () => {
      const definitions = NEWS_SOURCES[category];
      const results = await Promise.allSettled(definitions.map((source) => loadSource(source, NEWS_LIMITS.freshReuseMs)));
      const failures = results.filter(({ status }) => status === "rejected");
      if (failures.length === definitions.length) throw failures[0].reason;
      const items = results.flatMap(({ value = [] }, index) => {
        const { weight, limit } = definitions[index];
        return value.slice(0, limit).map((item) => ({ ...item, weight }));
      });
      const clusters = rankItems(items);
      const snapshot = { clusters, stories: clusters.map(toStory), partial: failures.length > 0, loadedAt: Date.now() };
      categories.set(category, snapshot);
      return snapshot;
    });
  }

  async function loadSearch(query) {
    const now = Date.now();
    const terms = [...new Set([...titleTokens(query), ...query.split(" ").filter((term) => term.length > 1)])];
    const score = (cluster) => searchScore(cluster, query, terms, now);
    const loaded = await Promise.allSettled(NEWS_CATEGORIES.map((category) => loadCategory(category)));
    const matches = [];
    const urls = new Set();
    const add = (cluster) => {
      const key = urlKey(cluster.lead.url);
      if (urls.has(key) || matches.some(({ tokens }) => isSameEvent(tokens, cluster.tokens))) return;
      urls.add(key);
      matches.push(cluster);
    };
    for (const { value } of loaded) value?.clusters.filter((cluster) => score(cluster) > 0).forEach(add);

    if (matches.length < NEWS_LIMITS.searchEnough) {
      try {
        const url = `https://news.google.com/rss/search?${new URLSearchParams({ q: query, hl: "en-US", gl: "US", ceid: "US:en" })}`;
        const items = await fetchSource({ name: "Google News", url });
        rankItems(items.map((item) => ({ ...item, weight: 1 })), { now, maxPerDomain: 4 }).forEach(add);
      } catch (error) {
        if (loaded.every(({ status }) => status === "rejected")) throw error;
      }
    }
    return matches.map((cluster) => ({ cluster, score: score(cluster) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, NEWS_LIMITS.perSearch)
      .map(({ cluster }) => toStory(cluster));
  }

  async function search(rawQuery) {
    const query = rawQuery.toLowerCase();
    const stored = searches.get(query);
    if (stored && Date.now() - stored.loadedAt < NEWS_LIMITS.searchReuseMs) return stored.stories;
    return shared(`search:${query}`, async () => {
      const stories = await loadSearch(query);
      searches.delete(query);
      if (searches.size >= NEWS_LIMITS.maxSearches) searches.delete(searches.keys().next().value);
      searches.set(query, { stories, loadedAt: Date.now() });
      return stories;
    });
  }

  return { getCategory: loadCategory, search };
}

module.exports = {
  NEWS_CATEGORIES, NEWS_LIMITS, NEWS_SOURCES, articleURL, cleanTitle, createNewsSource, decodeText, isBlocked,
  parseFeed, parseLobsters, rankItems, toStory, urlKey,
};
