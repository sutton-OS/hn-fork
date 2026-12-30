import { getItem } from "./api.js?v=53";
import { closeOpenSheet } from "./sheet.js";
import { getSafeUrl } from "./utils.js";

let alertRequest;

function storyLink(id, url, title) {
  const link = document.createElement("a");
  link.href = url;
  link.textContent = title || "Hacker News story " + id;
  link.dataset.storyId = String(id);
  return link;
}

async function openAlertStory(app, id, { restore = false, beforeOpen } = {}) {
  alertRequest?.abort();
  const controller = new AbortController();
  alertRequest = controller;
  const { signal } = controller;
  try {
    const [{ openPreview }, item] = await Promise.all([
      import("./preview.js"),
      getItem(id, { signal }).catch(() => null),
    ]);
    if (signal.aborted || (restore && !history.state?.alertStory)) return;
    await closeOpenSheet();
    if (signal.aborted) return;
    const publisher = getSafeUrl(item?.url);
    const discussion = "https://news.ycombinator.com/item?id=" + id;
    const target = publisher ? new URL(publisher) : null;
    const hnOnly = !target || (target.hostname === "news.ycombinator.com" && target.pathname === "/item" &&
      target.searchParams.get("id") === String(id));
    const rowLink = app.querySelector('.story-title a[data-story-id="' + id + '"]');
    const link = storyLink(id, publisher || discussion, item?.title || rowLink?.textContent);
    beforeOpen?.();
    openPreview(link, restore, { hnOnly, text: item?.text, returnFocus: rowLink });
  } catch {
    if (signal.aborted) return;
    beforeOpen?.();
    location.hash = "/item/" + id;
  }
}

export function wireNotificationStories(app) {
  navigator.serviceWorker?.addEventListener("message", event => {
    const id = Number(event.data?.id);
    if (event.data?.type === "open-story" && Number.isSafeInteger(id) && id > 0 && id <= 999999999999) {
      void openAlertStory(app, id);
    }
  });
  // Back, Forward, or a reload can land on an alert that was open.
  const restore = () => {
    const { alertStory, storyId } = history.state ?? {};
    if (alertStory && /^\d{1,12}$/.test(String(storyId)) && Number(storyId) > 0) {
      void openAlertStory(app, Number(storyId), { restore: true });
    }
  };
  window.addEventListener("popstate", restore);
  const value = new URL(location.href).searchParams.get("story");
  if (value === null) {
    restore();
    return;
  }
  const clean = () => {
    const url = new URL(location.href);
    url.searchParams.delete("story");
    history.replaceState(history.state, "", url);
  };
  if (/^\d{1,12}$/.test(value) && Number(value) > 0) {
    void openAlertStory(app, Number(value), { beforeOpen: clean });
  } else clean();
}
