import { FEEDS, FEED_SAVED, FEED_SEARCH } from "./config.js";
import { FEED_WSJ, FEED_WSJ_TOP, isWsjFeed, tabId } from "./feed-cache.js?v=51";
import {
  SEARCH_RANGES, SEARCH_SORTS, SEARCH_POINTS, SEARCH_COMMENTS, getSearch, setSearch,
} from "./search.js?v=51";
import { escapeHTML } from "./utils.js";

const feedLabels = { best: "Best", top: "Top", new: "New", wsj: "WSJ", saved: "Saved" };

const wsjViews = [[FEED_WSJ_TOP, "Top"], [FEED_WSJ, "New"]];

export function createUI({ app, getCurrentFeed, setFeed, saved }) {
  // A tap or focus anywhere else closes an open feed menu.
  const closeFeedMenuOutside = (event) => {
    const open = app.querySelector("[data-feed-menu]:not([hidden])");
    if (!open || open.parentElement.contains(event.target)) return;
    toggleFeedMenu(null, false);
  };
  document.addEventListener("pointerdown", closeFeedMenuOutside);
  document.addEventListener("focusin", closeFeedMenuOutside);

  const CARET = `<svg class="feed-option-caret" viewBox="0 0 24 24" width="12" height="12" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6"/></svg>`;

  /** HN and WSJ each open a menu of their lists. */
  function feedTabs() {
    const current = getCurrentFeed();
    const onWsj = isWsjFeed(current);
    const onHn = FEEDS.includes(current);
    const groups = [
      { key: "hn", feed: FEEDS[0], label: "HN", name: "HN, Hacker News", menu: "Hacker News stories",
        active: onHn, choices: FEEDS.map(feed => [feed, feedLabels[feed]]) },
      { key: "wsj", feed: FEED_WSJ, label: "WSJ", name: "WSJ, Wall Street Journal", menu: "WSJ stories",
        active: onWsj, choices: wsjViews },
    ];
    const tab = ({ key, feed, label, name, menu, active, choices }) => {
      const view = active ? choices.find(([value]) => value === current)?.[1] : "";
      return `
        <div class="feed-tab" role="none">
          <button class="feed-option" type="button" role="tab" id="${tabId(feed)}"
            aria-controls="feed-panel" aria-haspopup="menu" aria-expanded="false" data-menu-toggle="${key}"
            aria-label="${name}${view ? `, ${view}` : ""}" aria-selected="${active}"
            tabindex="${active || (key === "hn" && !onWsj) ? 0 : -1}">${label}${CARET}</button>
          <div class="feed-menu" role="menu" aria-label="${menu}" data-feed-menu="${key}" hidden>
            ${choices.map(([value, text]) => `
              <button class="feed-menu-item" type="button" role="menuitemradio" data-feed-option="${value}"
                aria-checked="${value === current}" tabindex="-1">${text}</button>
            `).join("")}
          </div>
        </div>
      `;
    };
    return `
      <div class="feed-picker" role="tablist" aria-label="Story feed" data-feed-picker>
        ${groups.map(tab).join("")}
      </div>
    `;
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

  /** Opens one feed menu, or closes them all, and focuses its checked item. */
  function toggleFeedMenu(key, open) {
    for (const menu of app.querySelectorAll("[data-feed-menu]")) {
      const show = open && menu.dataset.feedMenu === key;
      menu.hidden = !show;
      app.querySelector(`[data-menu-toggle="${menu.dataset.feedMenu}"]`)?.setAttribute("aria-expanded", String(show));
      if (!show) continue;
      const items = [...menu.querySelectorAll("[role=menuitemradio]")];
      (items.find(item => item.getAttribute("aria-checked") === "true") || items[0]).focus({ preventScroll: true });
    }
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

    root.querySelector("[data-feed-option='saved']")?.addEventListener("click", (event) => {
      const button = event.currentTarget;
      const hadFocus = document.activeElement === button;
      setFeed(FEED_SAVED);
      if (hadFocus) document.getElementById(button.id)?.focus({ preventScroll: true });
    });

    const picker = root.querySelector("[data-feed-picker]");
    if (!picker) return;

    picker.addEventListener("click", (event) => {
      const toggle = event.target.closest("[data-menu-toggle]");
      if (toggle) {
        toggleFeedMenu(toggle.dataset.menuToggle, toggle.getAttribute("aria-expanded") !== "true");
        return;
      }
      const item = event.target.closest("[data-feed-option]");
      if (!item) return;
      const tab = item.closest(".feed-tab").querySelector("[role=tab]");
      toggleFeedMenu(null, false);
      tab.focus({ preventScroll: true });
      const feed = item.dataset.feedOption;
      if (feed === getCurrentFeed()) return;
      setFeed(feed);
      document.getElementById(tab.id)?.focus({ preventScroll: true });
    });

    picker.addEventListener("keydown", (event) => {
      const menu = event.target.closest("[data-feed-menu]");
      if (!menu) {
        const toggle = event.target.closest("[data-menu-toggle]");
        if (!toggle || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
        event.preventDefault();
        toggleFeedMenu(toggle.dataset.menuToggle, true);
        return;
      }
      const tab = menu.closest(".feed-tab").querySelector("[role=tab]");
      const items = [...menu.querySelectorAll("[role=menuitemradio]")];
      const index = items.indexOf(document.activeElement);
      let next;
      switch (event.key) {
        case "ArrowDown": next = (index + 1) % items.length; break;
        case "ArrowUp": next = (index + items.length - 1) % items.length; break;
        case "Home": next = 0; break;
        case "End": next = items.length - 1; break;
        case "Escape":
          event.preventDefault();
          toggleFeedMenu(null, false);
          tab.focus({ preventScroll: true });
          return;
        case "Tab":
          toggleFeedMenu(null, false);
          return;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
      items[next].focus({ preventScroll: true });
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
    const hasSearchBar = isFeed && FEEDS.includes(getCurrentFeed());
    const leftContent = content.trim() || feedTabs();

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
        ${hasSearchBar ? `
          <form class="search-bar" id="feed-search-bar" role="search" data-search-bar hidden>
            <input class="search-input" type="search" name="q" maxlength="200" placeholder="Search stories from any date"
              aria-label="Search stories" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
          </form>
        ` : ""}
      </header>
    `;
  }

  return { wireFeedToggleButtons, topbar, searchForm, toggleSearchBar };
}
