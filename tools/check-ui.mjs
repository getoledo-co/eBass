// checks that the UI still honours every contract the js depends on.
// run: node tools/check-ui.mjs
import fs from 'node:fs';

const html = fs.readFileSync('index.html', 'utf8');
const statics = new Set([...html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]));
const js = ['assets/js/extractor.js', 'assets/js/download.js', 'assets/js/core.js',
  'assets/js/sources.js', 'assets/js/links.js']
  .map((f) => fs.readFileSync(f, 'utf8')).join('\n');

const need = [...new Set([...js.matchAll(/getElementById\(\s*['"`]([A-Za-z0-9_-]+)/g)]
  .map((m) => m[1]))].filter((i) => !['track-', 'dl-badge-', 'adminBgPick', 'btnClearUrl'].includes(i));
const missing = need.filter((i) => !statics.has(i));

const handlers = [...new Set([...html.matchAll(/on(?:click|input|keydown|paste|blur|change)="([A-Za-z0-9_$]+)\(/g)].map((m) => m[1]))];
const absent = handlers.filter((h) => !new RegExp(`(function\\s+${h}\\b|window\\.${h}\\s*=)`).test(js));

const css = ['assets/css/base.css', 'assets/css/components.css', 'assets/css/app.css']
  .map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const selectors = ['main', '.app-header', '.col-controls', '.stretch-results', '.badges-container',
  '.custom-modal-card', '.pill', '.zarbig-opt-item', '.is-active', '.is-online',
  '.is-unsupported', '.is-fullscreen', '.is-ready', '.owned-list', '.show', '.pointer-light', '#modalInput',
  '#modalBtnConfirm', '#modalBtnCancel', '#zbModalInput', '#zbModalConfirm', '#zbModalCancel',
  '#zbModalCheck', '[aria-controls='];
const unstyled = selectors.filter((s) => !css.includes(s));

const fail = [];
if (missing.length) fail.push('ids missing in index.html: ' + missing.join(', '));
if (absent.length) fail.push('handlers without a function: ' + absent.join(', '));
if (unstyled.length) fail.push('selectors not styled in css: ' + unstyled.join(', '));

console.log(fail.length ? fail.join('\n') : `ok: ${need.length} ids, ${handlers.length} handlers, ${selectors.length} selectors`);
process.exit(fail.length ? 1 : 0);
