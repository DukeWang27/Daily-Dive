// Loads the browser scripts of Ascent (ascent/*.js, plain scripts that set window.X) into Node for tools and tests.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
module.exports = (...files) => {
  const ctx = { window: {}, console, Math, JSON, Date, Set, Map, Array, Object, String, Number, RegExp };
  ctx.globalThis = ctx.window; vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, 'ascent', f), 'utf8'), ctx, { filename: f });
  return ctx.window;
};
