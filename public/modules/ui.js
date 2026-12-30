import { FEEDS, FEED_SAVED, FEED_SEARCH } from "./config.js";
import { FEED_NEWS_SEARCH, NEWS_FEEDS, isNewsFeed, tabId } from "./feed-cache.js?v=53";
import {
  SEARCH_RANGES, SEARCH_SORTS, SEARCH_POINTS, SEARCH_COMMENTS, getNewsQuery, getSearch, setNewsQuery, setSearch,
} from "./search.js?v=53";
import { escapeHTML } from "./utils.js";

const feedLabels = { best: "Best", top: "Top", new: "New" };
const newsLabels = {
  "news-top": "Top", "news-tech": "Tech", "news-world": "World", "news-business": "Business", "news-science": "Science",
};

export function createUI({ app, getCurrentFeed, setFeed, saved }) {
  /** The News tab returns to the category last read. */
  let newsFeed = NEWS_FEEDS[0];

  function tablist(label, tabs, className = "") {
    // Saved and Search have no tab here, so the first one stays reachable.
    const reachable = tabs.find(({ selected }) => selected) || tabs[0];
    return `
      <div class="feed-picker${className}" role="tablist" aria-label="${label}" data-feed-picker>
        ${tabs.map((tab) => `
          <button class="feed-option" type="button" role="tab" id="${tab.id}"
            aria-controls="feed-panel" aria-selected="${tab.selected}" data-feed-option="${tab.feed}"
            tabindex="${tab === reachable ? 0 : -1}">${tab.label}</button>
        `).join("")}
      </div>
    `;
  }

  function feedTabs() {
    const current = getCurrentFeed();
    if (NEWS_FEEDS.includes(current)) newsFeed = current;
    return tablist("Story feed", [
      ...FEEDS.map((feed) => ({ feed, id: tabId(feed), label: feedLabels[feed], selected: feed === current })),
      { feed: newsFeed, id: "feed-tab-news", label: "News", selected: isNewsFeed(current) },
    ]);
  }

  function newsTabs() {
    const current = getCurrentFeed();
    return tablist("News category", NEWS_FEEDS.map((feed) => (
      { feed, id: tabId(feed), label: newsLabels[feed], selected: feed === current }
    )), " news-picker");
  }

  function savedButton() {
    const onSaved = getCurrentFeed() === FEED_SAVED;
    return `
      <button class="saved-toggle" type="button" id="${tabId(FEED_SAVED)}"
        data-feed-option="${FEED_SAVED}" ${onSaved ? 'aria-current="page"' : ""}>
        <span class="visually-hidden">Saved <span data-saved-count>${saved.count()}</span></span>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
          stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 4h12v16l-6-4-6 4z"/>
        </svg>
      </button>
    `;
  }

  const options = (choices, selected) => choices.map(([value, label]) =>
    `<option value="${value}"${String(value) === String(selected) ? " selected" : ""}>${label}</option>`).join("");

  /** The query box and filters, shown above the list on the Search view. */
  function searchForm() {
    if (getCurrentFeed() === FEED_NEWS_SEARCH) {
      return `
        <form class="search-form" role="search" data-search-form>
          <div class="search-row">
            <input class="search-input" type="search" name="q" value="${escapeHTML(getNewsQuery())}" maxlength="200"
              placeholder="Search news headlines" aria-label="Search news"
              autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
            <button class="btn" type="submit">Search</button>
          </div>
        </form>
      `;
    }
    if (getCurrentFeed() !== FEED_SEARCH) return "";
    const search = getSearch();
    const field = (name, label, choices) => `
      <label class="search-field">${label}
        <select name="${name}">${options(choices, search[name])}</select>
      </label>
    `;
    return `
      <form class="search-form" role="search" data-search-form>
        <div class="search-row">
          <input class="search-input" type="search" name="q" value="${escapeHTML(search.q)}" maxlength="200"
            placeholder="Search stories from any date" aria-label="Search stories"
            autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
          <button class="btn" type="submit">Search</button>
        </div>
        <div class="search-filters">
          ${field("range", "Date", SEARCH_RANGES)}
          <span class="search-custom" data-search-custom ${search.range === "custom" ? "" : "hidden"}>
            <label class="search-field">From <input type="date" name="from" value="${escapeHTML(search.from)}" aria-describedby="search-date-error" /></label>
            <label class="search-field">To <input type="date" name="to" value="${escapeHTML(search.to)}" aria-describedby="search-date-error" /></label>
          </span>
          ${field("sort", "Sort", SEARCH_SORTS)}
          ${field("points", "Points", SEARCH_POINTS)}
          ${field("comments", "Comments", SEARCH_COMMENTS)}
        </div>
        <p class="status" id="search-date-error" role="alert" hidden></p>
      </form>
    `;
  }

  function toggleSearchBar(open) {
    const toggle = app.querySelector("[data-search-toggle]");
    const bar = app.querySelector("[data-search-bar]");
    if (!toggle || !bar) return false;
    const expanded = open ?? bar.hidden;
    toggle.setAttribute("aria-expanded", String(expanded));
    bar.hidden = !expanded;
    (expanded ? bar.elements.q : toggle).focus({ preventScroll: true });
    return true;
  }

  function wireSearchForm(form) {
    if (getCurrentFeed() === FEED_NEWS_SEARCH) {
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        setNewsQuery(form.elements.q.value);
        setFeed(FEED_NEWS_SEARCH);
      });
      return;
    }
    const custom = form.querySelector("[data-search-custom]");
    const dateError = form.querySelector("#search-date-error");
    const showDateError = (message = "") => {
      dateError.hidden = !message;
      dateError.textContent = message;
      if (message) form.elements.to.setAttribute("aria-invalid", "true");
      else form.elements.to.removeAttribute("aria-invalid");
    };
    const run = () => {
      if (!setSearch(Object.fromEntries(new FormData(form)))) {
        showDateError("From must be on or before To.");
        return;
      }
      showDateError();
      setFeed(FEED_SEARCH);
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      run();
    });
    form.addEventListener("change", (event) => {
      if (event.target.name === "range") custom.hidden = event.target.value !== "custom";
      const { from, to } = form.elements;
      if (custom.hidden || !from.value || !to.value || from.value <= to.value) showDateError();
      // A filter changes the results only once there is a query, and custom dates once they are chosen.
      if (!form.elements.q.value.trim() || event.target.name === "q") return;
      if (event.target.name === "range" && event.target.value === "custom") return;
      run();
    });
  }

  function wireFeedToggleButtons(root = app) {
    const form = root.querySelector("[data-search-form]");
    if (form) wireSearchForm(form);
    const bar = root.querySelector("[data-search-bar]");
    root.querySelector("[data-search-toggle]")?.addEventListener("click", () => toggleSearchBar());
    bar?.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      toggleSearchBar(false);
    });
    // Enter with nothing typed still opens Search, to reach its filters.
    bar?.addEventListener("submit", (event) => {
      event.preventDefault();
      const q = event.currentTarget.elements.q.value;
      if (isNewsFeed(getCurrentFeed())) {
        setNewsQuery(q);
        setFeed(FEED_NEWS_SEARCH);
      } else {
        setSearch({ q });
        setFeed(FEED_SEARCH);
      }
      app.querySelector("[data-search-form] .search-input")?.focus({ preventScroll: true });
    });

    root.querySelector("[data-feed-option='saved']")?.addEventListener("click", (event) => {
      const button = event.currentTarget;
      const hadFocus = document.activeElement === button;
      setFeed(FEED_SAVED);
      if (hadFocus) document.getElementById(button.id)?.focus({ preventScroll: true });
    });

    root.querySelectorAll("[data-feed-picker]").forEach(wirePicker);
  }

  function wirePicker(picker) {
    picker.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-feed-option]");
      if (!tab || tab.dataset.feedOption === getCurrentFeed()) return;
      setFeed(tab.dataset.feedOption);
      document.getElementById(tab.id)?.focus({ preventScroll: true });
    });

    picker.addEventListener("keydown", (event) => {
      const tabs = Array.from(picker.querySelectorAll("[role=tab]"));
      const index = tabs.indexOf(event.target);
      if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;

      let next;
      switch (event.key) {
        case "ArrowLeft":
          next = (index + tabs.length - 1) % tabs.length;
          break;
        case "ArrowRight":
          next = (index + 1) % tabs.length;
          break;
        case "Home":
          next = 0;
          break;
        case "End":
          next = tabs.length - 1;
          break;
        default:
          return;
      }

      event.preventDefault();
      tabs[index].tabIndex = -1;
      tabs[next].tabIndex = 0;
      tabs[next].focus();
    });

    picker.addEventListener("focusout", (event) => {
      if (picker.contains(event.relatedTarget)) return;
      // The Search view has no selected tab, so the first one stays reachable.
      const selectedTab = picker.querySelector('[aria-selected="true"]') || picker.querySelector("[role=tab]");
      event.target.tabIndex = -1;
      selectedTab.tabIndex = 0;
    });
  }

  function topbar(content = "") {
    const isFeed = !content.trim();
    const current = getCurrentFeed();
    const isNews = isFeed && isNewsFeed(current);
    const hasSearchBar = isFeed && (FEEDS.includes(current) || NEWS_FEEDS.includes(current));
    const searchLabel = isNews ? "Search news" : "Search stories";
    const leftContent = content.trim() || feedTabs();

    return `
      <header class="topbar${hasSearchBar ? " topbar-searchable" : ""}${isNews ? " topbar-news" : ""}">
        <div class="topbar-start">${leftContent}</div>
        <div class="topbar-actions">
          ${hasSearchBar ? `
            <button class="search-toggle" type="button" aria-label="Search" aria-expanded="false"
              aria-controls="feed-search-bar" data-search-toggle>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
                stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="m15.1 15.1 4.4 4.4" />
              </svg>
            </button>
          ` : ""}
          ${isFeed ? savedButton() : ""}
          <button class="alerts-toggle" type="button" aria-label="Alerts" aria-haspopup="dialog" data-alerts>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
              stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>
            </svg>
          </button>
          <button
            class="theme-toggle"
            type="button"
            aria-label="Toggle theme"
            aria-pressed="${document.documentElement.dataset.theme === "light"}"
            data-theme-toggle
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
              stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path class="theme-moon" d="M20.9 13.4A9 9 0 0 1 10.6 3.1a9 9 0 1 0 10.3 10.3Z"/>
              <g class="theme-sun">
                <circle cx="12" cy="12" r="4"/>
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>
              </g>
            </svg>
          </button>
        </div>
        ${isNews ? newsTabs() : ""}
        ${hasSearchBar ? `
          <form class="search-bar" id="feed-search-bar" role="search" data-search-bar hidden>
            <input class="search-input" type="search" name="q" maxlength="200" placeholder="${isNews ? "Search news headlines" : "Search stories from any date"}"
              aria-label="${searchLabel}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
          </form>
        ` : ""}
      </header>
    `;
  }

  return { wireFeedToggleButtons, topbar, searchForm, toggleSearchBar };
}
