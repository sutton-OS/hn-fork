const pickFeed = (page, name, { tap = false } = {}) => {
  const tab = page.getByRole("tab", { name, exact: true });
  return tap ? tab.tap() : tab.click();
};

module.exports = { pickFeed };
