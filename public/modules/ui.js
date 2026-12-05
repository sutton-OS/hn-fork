import { FEEDS, FEED_SAVED, FEED_SEARCH } from "./config.js";
import { FEED_WSJ, FEED_WSJ_TOP, isWsjFeed, tabId } from "./feed-cache.js?v=49";
import {
  SEARCH_RANGES, SEARCH_SORTS, SEARCH_POINTS, SEARCH_COMMENTS, getSearch, setSearch,
} from "./search.js?v=49";
import { escapeHTML } from "./utils.js";

const feedLabels = { best: "Best", top: "Top", new: "New", wsj: "WSJ", saved: "Saved" };

const WSJ_VIEW_KEY = "hnx-wsj-view";
const wsjViews = [[FEED_WSJ_TOP, "Top"], [FEED_WSJ, "New"]];

export function createUI({ app, getCurrentFeed, setFeed, saved }) {
  let wsjView = FEED_WSJ_TOP;
  try {
    if (localStorage.getItem(WSJ_VIEW_KEY) === FEED_WSJ) wsjView = FEED_WSJ;
  } catch {
    // The tab opens on Top when storage is unavailable.
  }

  function setWsjView(feed) {
    wsjView = feed;
    try {
      localStorage.setItem(WSJ_VIEW_KEY, feed);
    } catch {
      // The choice still lasts until the page reloads.
    }
    setFeed(feed);
  }

  function getFeedTab(feed) {
    const isWsj = feed === FEED_WSJ;
    const isActive = isWsj ? isWsjFeed(getCurrentFeed()) : feed === getCurrentFeed();
    return `
      <button
        class="feed-option"
        type="button"
        role="tab"
        id="${tabId(feed)}"
        data-feed-option="${isWsj ? wsjView : feed}"
        aria-controls="feed-panel"
        ${isWsj ? 'aria-label="WSJ, Wall Street Journal"' : ""}
        aria-selected="${isActive}"
        tabindex="${isActive || (feed === FEEDS[0] && getCurrentFeed() === FEED_SEARCH) ? 0 : -1}"
      >${feedLabels[feed]}${feed === FEED_SAVED ? ` <span class="saved-count" data-saved-count>${saved.count()}</span>` : ""}</button>
    `;
  }

  /** Top and New, shown above the list on the WSJ tab. */
  function wsjSwitch() {
    if (!isWsjFeed(getCurrentFeed())) return "";
    return `
      <div class="wsj-views" role="group" aria-label="WSJ stories" data-wsj-views>
        ${wsjViews.map(([feed, label]) => `
          <button class="wsj-view" type="button" id="wsj-view-${feed}" data-wsj-view="${feed}"
            aria-pressed="${feed === getCurrentFeed()}">${label}</button>
        `).join("")}
      </div>
    `;
  }

  const options = (choices, selected) => choices.map(([value, label]) =>
    `<option value="${value}"${String(value) === String(selected) ? " selected" : ""}>${label}</option>`).join("");

  /** The query box and filters, shown above the list on the Search view. */
  function searchForm() {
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
      setSearch({ q: event.currentTarget.elements.q.value });
      setFeed(FEED_SEARCH);
      app.querySelector("[data-search-form] .search-input")?.focus({ preventScroll: true });
    });

    root.querySelector("[data-wsj-views]")?.addEventListener("click", (event) => {
      const view = event.target.closest("[data-wsj-view]");
      if (!view || view.dataset.wsjView === getCurrentFeed()) return;
      const hadFocus = document.activeElement === view;
      setWsjView(view.dataset.wsjView);
      if (hadFocus) document.getElementById(view.id)?.focus({ preventScroll: true });
    });

    const picker = root.querySelector("[data-feed-picker]");
    if (!picker) return;

    picker.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-feed-option]");
      if (!tab) return;
      const hadFocus = document.activeElement === tab;
      setFeed(tab.dataset.feedOption);
      if (hadFocus) document.getElementById(tab.id)?.focus({ preventScroll: true });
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
    const hasSearchBar = !content.trim() && FEEDS.includes(getCurrentFeed());
    const leftContent = content.trim() || `
      <div class="feed-picker" role="tablist" aria-label="Story feed" data-feed-picker>
        ${[...FEEDS, FEED_WSJ, FEED_SAVED].map(getFeedTab).join("")}
      </div>
    `;

    return `
      <header class="topbar${hasSearchBar ? " topbar-searchable" : ""}">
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
        ${hasSearchBar ? `
          <form class="search-bar" id="feed-search-bar" role="search" data-search-bar hidden>
            <input class="search-input" type="search" name="q" maxlength="200" placeholder="Search stories from any date"
              aria-label="Search stories" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
          </form>
        ` : ""}
      </header>
    `;
  }

  return { wireFeedToggleButtons, topbar, wsjSwitch, searchForm, toggleSearchBar };
}
