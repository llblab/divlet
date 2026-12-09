import { $, uiScale } from './util.js';
import { emit } from './store.js';

/* The left sidebar hosts three panes: Layers, History (changes only) and Agent (the conversation with Pi).
   Their tabs sit under it and never go away: the active tab is lit, and pressing it again (or Esc) folds the
   sidebar, so a tab both switches and hides. */
const panel = $('#sidebar');
const buttons = { layers: $('#open-layers'), activity: $('#open-history'), agent: $('#open-agent') };
const panes = { layers: $('#layers'), activity: $('#activity'), agent: $('#agent') };
const LABELS = { layers: 'Layers', activity: 'History', agent: 'Agent' };
let current = 'layers';

export const tab = () => current;
export const isOpen = name => !panel.hidden && (!name || current === name);
export const widthSize = () => (panel.hidden ? 'wide' : panel.getBoundingClientRect().width / uiScale() < 265 ? 'tiny' : panel.getBoundingClientRect().width / uiScale() < 320 ? 'narrow' : 'wide');

export function show(name = current) {
  current = name;
  panel.hidden = false;
  for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== name;
  panel.setAttribute('aria-label', LABELS[name]);
  paint();
  emit('sidebar', { open: true, tab: name });
}

export function close() {
  if (panel.hidden) return;
  const was = current;
  panel.hidden = true;
  paint();
  emit('sidebar', { open: false, tab: was });
}

/**
 * The sidebar is resizable, so how much room its content has is a property of the panel, not of the viewport: a media query
 * cannot see it. `data-sidebar` on the document tells the panes how tight they are, and the width event lets text adapt
 * (the composer's placeholder and key hints are length-sensitive).
 */
const inspector = $('#inspector');

/**
 * Which side panels are open, published for layout rules: `none`, `left`, `right` or `both`. The chrome is opaque in every
 * state; the value only decides how the pills join an open panel.
 */
function paintPanels() {
  const left = !panel.hidden, right = !!inspector && !inspector.hidden;
  const state = left && right ? 'both' : left ? 'left' : right ? 'right' : 'none';
  if (document.documentElement.dataset.panels !== state) document.documentElement.dataset.panels = state;
}
new MutationObserver(paintPanels).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
if (inspector) new MutationObserver(paintPanels).observe(inspector, { attributes: true, attributeFilter: ['hidden'] });

function measure() {
  // Density thresholds are interface pixels, not the scaled screen pixels returned by the rectangle.
  const width = panel.hidden ? 0 : panel.getBoundingClientRect().width / uiScale();
  // Density follows the rendered width, independently of the header-derived minimum or saved preference.
  const size = width && width < 265 ? 'tiny' : width && width < 320 ? 'narrow' : 'wide';
  if (document.documentElement.dataset.sidebar !== size) {
    document.documentElement.dataset.sidebar = size;
    emit('sidebar-width', { size, width });
  }
}
new ResizeObserver(measure).observe(panel);
// The folded activity plaque belongs to the tab footer; phone sheets/breadcrumbs stay above its real height.
const footer = $('#sidebar-foot');
new ResizeObserver(() => {
  const extra = Math.max(0, footer.offsetHeight - $('#side-tabs').offsetHeight);
  document.documentElement.style.setProperty('--agent-float-h', `${extra}px`);
}).observe(footer);

const waveTimers = new WeakMap();

/** Split a tab's visible label into inline character spans so colour waves travel icon → letters without layout shift. */
export function prepareTabWave(button) {
  const label = button?.querySelector?.('.tool-label');
  if (!label || label.querySelector('.tab-ch')) return;
  const text = label.textContent || '';
  const fragment = document.createDocumentFragment();
  let index = 1;
  for (const ch of text) {
    const span = document.createElement('span');
    span.className = 'tab-ch';
    span.style.setProperty('--i', String(index++));
    span.textContent = ch;
    fragment.append(span);
  }
  label.replaceChildren(fragment);
}

/** Run one colour wave across a tab's icon and label glyphs, re-triggering cleanly on rapid updates. */
export function pulseTabWave(button) {
  if (!button?.classList) return;
  clearTimeout(waveTimers.get(button));
  button.classList.remove('tab-wave-once');
  void button.offsetWidth;
  button.classList.add('tab-wave-once');
  const chars = button.querySelectorAll?.('.tab-ch');
  const last = chars?.length ? chars[chars.length - 1] : null;
  const finish = () => {
    clearTimeout(waveTimers.get(button));
    waveTimers.delete(button);
    button.classList.remove('tab-wave-once');
  };
  last?.addEventListener('animationend', finish, { once: true });
  waveTimers.set(button, setTimeout(finish, 1400));
}

/** Toggle a pane: opening it, switching to it, or folding the sidebar when it is already showing. */
export function toggle(name) {
  if (isOpen(name)) close();
  else show(name);
}

function paint() {
  for (const [name, button] of Object.entries(buttons)) {
    button?.classList.toggle('on', isOpen(name));
    button?.setAttribute('aria-selected', String(isOpen(name)));
  }
  document.body.classList.toggle('has-sidebar', !panel.hidden);
  document.body.classList.toggle('has-ask', isOpen('agent'));
}
