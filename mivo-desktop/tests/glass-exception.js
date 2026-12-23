// The owner's one glass carve-out (2026-12-23) is the last block in
// styles.css: backdrop-filter on the details description panel, one
// surface per page, one layer, no repetition.
//
// The "no blur in this layer" guards below predate the carve-out and
// assert on whole layers of the sheet, so they read the sheet with that
// one block removed. What the block itself may contain is pinned in
// glass.test.js: one selector, one surface, no shadow.
const MARK = "/* The one glass exception";

const split = (css) => {
  const i = css.indexOf(MARK);
  return i === -1 ? [css, ""] : [css.slice(0, i), css.slice(i)];
};

module.exports = {
  MARK,
  // styles.css without the exception block.
  withoutGlass: (css) => split(css)[0],
  // The exception block itself, empty when there is none.
  glassBlock: (css) => split(css)[1],
};
