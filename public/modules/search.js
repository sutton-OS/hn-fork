/** Story search: the query and filters behind the Search view, kept for the life of the page. */
export const SEARCH_RANGES = [
  ["all", "Any time"],
  ["day", "Past day"],
  ["week", "Past week"],
  ["month", "Past month"],
  ["year", "Past year"],
  ["custom", "Custom dates"],
];
export const SEARCH_SORTS = [["relevance", "Relevance"], ["date", "Newest first"]];
export const SEARCH_POINTS = [[0, "Any points"], [10, "10+ points"], [50, "50+ points"], [100, "100+ points"], [500, "500+ points"]];
export const SEARCH_COMMENTS = [[0, "Any comments"], [10, "10+ comments"], [50, "50+ comments"], [100, "100+ comments"]];

const DEFAULTS = { q: "", range: "all", from: "", to: "", fromTs: null, beforeTs: null, sort: "relevance", points: "0", comments: "0" };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const allowed = (options, value, fallback) => (options.some(([option]) => String(option) === String(value)) ? String(value) : fallback);

let state = { ...DEFAULTS };
/** News has its own query, so searching there leaves a Hacker News search as it was. */
let newsQuery = "";

const cleanQuery = (value) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

export const getNewsQuery = () => newsQuery;
export const setNewsQuery = (value) => { newsQuery = cleanQuery(value); };

/** Use local calendar midnight, including on days with a clock change. */
function localDayStart(day, dayOffset = 0) {
  if (!day) return null;
  const [year, month, date] = day.split("-").map(Number);
  const start = new Date(0);
  start.setHours(0, 0, 0, 0);
  start.setFullYear(year, month - 1, date + dayOffset);
  return start.getTime() / 1000;
}

export function getSearch() {
  return state;
}

/** Keeps only values the server accepts, so a stale or edited form cannot send anything else. */
export function setSearch(next = {}) {
  const range = allowed(SEARCH_RANGES, next.range, DEFAULTS.range);
  const from = DAY.test(next.from) ? next.from : "";
  const to = DAY.test(next.to) ? next.to : "";
  const start = range === "custom" ? localDayStart(from) : null;
  const end = range === "custom" ? localDayStart(to, 1) : null;
  if (start !== null && end !== null && start >= end) return false;

  state = {
    q: cleanQuery(next.q),
    range,
    from,
    to,
    fromTs: start,
    beforeTs: end,
    sort: allowed(SEARCH_SORTS, next.sort, DEFAULTS.sort),
    points: allowed(SEARCH_POINTS, next.points, DEFAULTS.points),
    comments: allowed(SEARCH_COMMENTS, next.comments, DEFAULTS.comments),
  };
  return true;
}

export function hasSearch() {
  return state.q !== "";
}

/** The query string for the current search, leaving out filters left at their defaults. */
export function searchQuery() {
  const params = new URLSearchParams({ q: state.q });
  if (state.range !== DEFAULTS.range) params.set("range", state.range);
  if (state.range === "custom") {
    if (state.from) params.set("from", state.from);
    if (state.to) params.set("to", state.to);
    if (state.fromTs !== null) params.set("fromTs", state.fromTs);
    if (state.beforeTs !== null) params.set("beforeTs", state.beforeTs);
  }
  if (state.sort !== DEFAULTS.sort) params.set("sort", state.sort);
  if (state.points !== DEFAULTS.points) params.set("points", state.points);
  if (state.comments !== DEFAULTS.comments) params.set("comments", state.comments);
  return params.toString();
}
