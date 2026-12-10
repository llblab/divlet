// Browser-side inspector plugin surface. Writes still pass through the selected editor's validated queue.
export { registerPanel, registerStyleReader } from './panels.js';
export { classes } from './host.js';
export { descriptor, undo, redo } from './store.js';
export { attachSuggest } from './suggest.js';
export { el, icon } from './util.js';
