// HN and WSJ each open a menu of their lists.
async function pickFeed(page, tab, name, { tap = false } = {}) {
  const press = locator => (tap ? locator.tap() : locator.click());
  await press(page.getByRole("tab", { name: tab }));
  await press(page.getByRole("menuitemradio", { name, exact: true }));
}

const pickHn = (page, name, options) => pickFeed(page, /^HN\b/, name, options);
const pickWsj = (page, name = "Top", options) => pickFeed(page, /^WSJ\b/, name, options);

module.exports = { pickHn, pickWsj };
