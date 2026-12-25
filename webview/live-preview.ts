import './live-preview.css';
import './styles/tooltip.css';
import { installTooltips } from './lib/tooltip';
import { vscode } from './lib/vscode';

type Props = Record<string, unknown>;
type Mode = 'fields' | 'json';
type Status = 'idle' | 'connecting' | 'live' | 'warning' | 'error';
interface Saved { open?: boolean; width?: number; mode?: Mode; view?: View; screen?: Screen }
/** Panel renders at the panel's width, as before; Desktop and Mobile render at a screen width and zoom out when needed. */
type Screen = 'fit' | 'desktop' | 'mobile';
const SCREEN_WIDTH: Record<Exclude<Screen, 'fit'>, number> = { desktop: 1280, mobile: 390 };
type View = 'single' | 'grid';
type Axis = { prop: string; values: (string | number)[]; default?: string | number };

const channel = 'react-atlas-v1';
const option = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Option' : 'Alt';
const LIVE_HINT = `Live: updates when you save.\n${option}-click a component in the preview to open its definition.\n${option}+Shift-click to open the exact JSX line.`;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const nameEl = $('name');
const statusEl = $('status');
const statusText = $('status-text');
const stage = $('stage');
const message = $('message');
const errorEl = $('error');
const errorText = $('error-text');
const inspector = $('inspector');
const resizer = $('resizer');
const fieldsEl = $('fields');
const jsonEl = $<HTMLTextAreaElement>('json');
const inspectorError = $('inspector-error');
const applyButton = $<HTMLButtonElement>('apply');
const resetButton = $<HTMLButtonElement>('reset');
const propsButton = $<HTMLButtonElement>('props');

const saved: Saved = (vscode.getState() as Saved | null) ?? {};
let open = saved.open ?? false;
let width = saved.width ?? 280;
let mode: Mode = saved.mode ?? 'fields';
/** Preview or Variants; remembered between components, used where a component has variants. */
let view: View = saved.view ?? 'single';
let screen: Screen = saved.screen === 'desktop' || saved.screen === 'mobile' ? saved.screen : 'fit';
/** How wide the rendered component is at the current screen width, as the frame reports it; 0 until it does. */
let contentWidth = 0;
/** The variant axis shown in Variants, per component (axes differ between components). */
let axisIndex = 0;
let axes: Axis[] = [];

let frame: HTMLIFrameElement | undefined;
let url = '';
let connected = false;
let wait: ReturnType<typeof setTimeout> | undefined;
let flash: ReturnType<typeof setTimeout> | undefined;
let generated: Props | undefined;
let applied: Props | undefined;
let edited = false;
let draft: Props = {};
let jsonInvalid = '';
const invalidFields = new Set<string>();
const calls = new Map<string, number>();

const isCallback = (value: unknown) => !!value && typeof value === 'object' && (value as Props).__ra_callback === true && Object.keys(value as Props).length === 1;
const isComponent = (value: unknown) => !!value && typeof value === 'object' && typeof (value as Props).__ra_component === 'string' && Object.keys(value as Props).length === 1;
const isDate = (value: unknown) => !!value && typeof value === 'object' && typeof (value as Props).__ra_date === 'string' && Object.keys(value as Props).length === 1;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const persist = () => vscode.setState({ open, width, mode, view, screen } satisfies Saved);

function setStatus(state: Status, text: string, detail = '') {
  statusEl.dataset.state = state;
  statusText.textContent = text;
  statusEl.title = detail || text;
}
function showMessage(text: string, action?: { label: string; title?: string; run: () => void }) {
  message.replaceChildren(text);
  if (action) {
    const button = document.createElement('button');
    button.className = 'secondary';
    button.textContent = action.label;
    if (action.title) button.title = action.title;
    button.addEventListener('click', action.run);
    message.append(button);
  }
  message.hidden = false;
}
function showError(text = '') {
  errorEl.hidden = !text;
  errorText.textContent = text;
}
function post(data: Props) {
  if (frame?.contentWindow && url) frame.contentWindow.postMessage({ channel, ...data }, new URL(url).origin);
}
function clearFrame() {
  frame?.remove(); frame = undefined; url = ''; connected = false; clearTimeout(wait);
  generated = applied = undefined; draft = {}; edited = false; calls.clear();
  axes = []; axisIndex = 0; contentWidth = 0;
  showError(); renderInspector(); renderViews(); fitFrame();
}

// ---------- Inspector ----------

function dirty() { return !!applied && !jsonInvalid && !invalidFields.size && !same(draft, applied); }
function updateButtons() {
  applyButton.disabled = !applied || !!jsonInvalid || invalidFields.size > 0 || !dirty();
  resetButton.disabled = !applied || (!edited && !dirty());
  inspectorError.hidden = !jsonInvalid;
  inspectorError.textContent = jsonInvalid;
}
function layout() {
  inspector.hidden = resizer.hidden = !open;
  propsButton.setAttribute('aria-pressed', String(open));
  inspector.style.width = width + 'px';
  for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) tab.setAttribute('aria-selected', String(tab.dataset.mode === mode));
  fieldsEl.hidden = mode !== 'fields';
  jsonEl.hidden = mode !== 'json';
}

function field(key: string, value: unknown) {
  const row = document.createElement('label');
  row.className = 'field';
  const label = document.createElement('span');
  label.className = 'field-name';
  label.textContent = key;
  label.title = key;
  row.append(label);
  let control: HTMLElement;
  if (isCallback(value)) {
    control = document.createElement('span');
    control.className = 'callback';
    const count = calls.get(key) ?? 0;
    control.textContent = count ? `ƒ called ×${count}` : 'ƒ callback';
    control.title = 'Sample callback. Calls are counted here.';
    row.classList.add('readonly');
  } else if (isComponent(value)) {
    // A component prop: the real component from the app, or a placeholder.
    const reference = (value as { __ra_component: string }).__ra_component;
    control = document.createElement('span');
    control.className = 'callback';
    const placeholder = reference.startsWith('placeholder');
    control.textContent = placeholder ? '◇ placeholder' : '◇ ' + reference.slice(reference.lastIndexOf('#') + 1);
    control.title = placeholder ? 'Component prop. No component was found in the app or the type, so a placeholder is rendered.'
      : `Component prop: ${reference.replace('#', ' → ')}, from how the app uses it or from the prop's type.`;
    row.classList.add('readonly');
  } else if (isDate(value)) {
    // Date props are edited as ISO text and rendered as real Date objects.
    const input = document.createElement('input');
    input.type = 'text';
    input.value = (value as { __ra_date: string }).__ra_date;
    input.spellcheck = false;
    input.title = 'Date (ISO 8601), for example 2025-03-14 or 2025-03-14T10:30:00Z';
    input.addEventListener('input', () => {
      const valid = !Number.isNaN(Date.parse(input.value));
      input.classList.toggle('invalid', !valid);
      if (valid) { invalidFields.delete(key); draft[key] = { __ra_date: input.value }; } else invalidFields.add(key);
      updateButtons();
    });
    control = input;
  } else if (typeof value === 'boolean') {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = value;
    input.addEventListener('change', () => { draft[key] = input.checked; updateButtons(); });
    control = input;
  } else if (typeof value === 'number' || typeof value === 'string') {
    const input = document.createElement('input');
    input.type = typeof value === 'number' ? 'number' : 'text';
    if (typeof value === 'number') input.step = 'any';
    input.value = String(value);
    input.spellcheck = false;
    input.addEventListener('input', () => {
      if (typeof value === 'number') {
        const number = input.valueAsNumber;
        input.classList.toggle('invalid', Number.isNaN(number));
        if (Number.isNaN(number)) invalidFields.add(key); else { invalidFields.delete(key); draft[key] = number; }
      } else draft[key] = input.value;
      updateButtons();
    });
    control = input;
  } else {
    // Objects, arrays and null are edited as JSON in place.
    const area = document.createElement('textarea');
    area.className = 'mono';
    area.spellcheck = false;
    area.value = JSON.stringify(value, null, 2);
    area.rows = Math.min(6, area.value.split('\n').length);
    area.addEventListener('input', () => {
      try { draft[key] = JSON.parse(area.value); invalidFields.delete(key); area.classList.remove('invalid'); }
      catch { invalidFields.add(key); area.classList.add('invalid'); }
      updateButtons();
    });
    control = area;
  }
  control.classList.add('control');
  row.append(control);
  return row;
}

function renderInspector() {
  invalidFields.clear();
  if (!applied) {
    fieldsEl.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Waiting for the component…' }));
    jsonEl.value = '';
  } else if (!Object.keys(draft).length) {
    fieldsEl.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'No props.' }));
  } else {
    fieldsEl.replaceChildren(...Object.entries(draft).map(([key, value]) => field(key, value)));
  }
  if (!jsonInvalid) jsonEl.value = applied ? JSON.stringify(draft, null, 2) : '';
  updateButtons();
}

function setMode(next: Mode) {
  if (next === mode) return;
  if (next === 'fields' && jsonInvalid) { jsonEl.focus(); return; }
  mode = next;
  persist();
  layout();
  renderInspector();
}

jsonEl.addEventListener('input', () => {
  try {
    const parsed = JSON.parse(jsonEl.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Props must be a JSON object.');
    draft = parsed;
    jsonInvalid = '';
  } catch (error) { jsonInvalid = error instanceof Error ? error.message : String(error); }
  updateButtons();
});

function apply() {
  if (applyButton.disabled) return;
  post({ type: 'setProps', props: clone(draft) });
}
function reset() {
  jsonInvalid = '';
  if (edited) post({ type: 'resetProps' });
  draft = clone((edited ? generated : applied) ?? {});
  renderInspector();
}
applyButton.addEventListener('click', apply);
resetButton.addEventListener('click', reset);
inspector.addEventListener('keydown', event => {
  const target = event.target as HTMLElement;
  if (event.key === 'Enter' && ((event.metaKey || event.ctrlKey) || (target instanceof HTMLInputElement && target.type !== 'checkbox'))) { event.preventDefault(); apply(); }
});
for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) tab.addEventListener('click', () => setMode(tab.dataset.mode as Mode));
propsButton.addEventListener('click', () => { open = !open; persist(); layout(); });

resizer.addEventListener('pointerdown', event => {
  event.preventDefault();
  resizer.setPointerCapture(event.pointerId);
  const startX = event.clientX;
  const startWidth = width;
  document.body.classList.add('resizing');
  const move = (e: PointerEvent) => {
    const max = Math.max(180, document.body.clientWidth - 160);
    width = Math.round(Math.min(max, Math.max(180, startWidth + startX - e.clientX)));
    inspector.style.width = width + 'px';
  };
  const up = () => {
    resizer.removeEventListener('pointermove', move);
    document.body.classList.remove('resizing');
    persist();
  };
  resizer.addEventListener('pointermove', move);
  resizer.addEventListener('pointerup', up, { once: true });
});
resizer.addEventListener('dblclick', () => { width = 280; persist(); layout(); });

// ---------- Messages ----------

// ---------- Outline of the component open in the editor ----------
type Outline = { id: string; name: string; file: string };
let outline: Outline | undefined;
/** The outline hidden with "Hide outline": it stays hidden until another component is opened. */
let hiddenOutline = '';
function sendOutline() {
  const show = outline && outline.id !== hiddenOutline;
  const base = outline?.file.replace(/\.[^.]+$/, '');
  post({ type: 'outline', outline: show ? {
    id: outline!.id,
    label: outline!.file + (outline!.name === base ? '' : ' · ' + outline!.name),
    title: `${outline!.name} is open in the editor. It is outlined wherever it renders in this preview.`,
  } : null });
}
function setOutline(next: Outline | undefined) {
  if (next?.id !== outline?.id) hiddenOutline = '';
  outline = next;
  if (connected) sendOutline();
}

function fromFrame(data: Props) {
  if (data.type === 'outlineHidden' && typeof data.id === 'string') { hiddenOutline = data.id; return; }
  if (data.type === 'variantPick' && typeof data.prop === 'string' && (typeof data.value === 'string' || typeof data.value === 'number')) {
    pickVariant(data.prop, data.value);
    setView('single');
    return;
  }
  if (data.type === 'openSource' && typeof data.url === 'string') { vscode.postMessage({ type: 'openSource', url: data.url }); return; }
  if (data.type === 'contentSize' && typeof data.width === 'number') { contentWidth = data.width; fitFrame(); return; }
  if (data.type === 'isolatedReady') {
    connected = true; clearTimeout(wait);
    const wasClean = !applied || !dirty();
    applied = data.props as Props;
    generated = data.generated as Props;
    edited = data.edited === true;
    if (wasClean) { draft = clone(applied); jsonInvalid = ''; }
    showError();
    setStatus('live', edited ? 'Live · edited props' : 'Live', LIVE_HINT);
    renderInspector();
    sendOutline();
    axes = Array.isArray(data.variants) ? (data.variants as Axis[]).filter(axis => axis && typeof axis.prop === 'string' && Array.isArray(axis.values)) : [];
    const shown = data.view as { mode?: string; axis?: number } | undefined;
    if (shown?.mode === 'grid') axisIndex = Number(shown.axis) || 0;
    renderViews();
    // The frame starts in the view it had; bring it in line with the one chosen here.
    const wanted = axes.length ? view : 'single';
    if ((shown?.mode ?? 'single') !== wanted || (wanted === 'grid' && (Number(shown?.axis) || 0) !== axisIndex)) sendView();
  } else if (data.type === 'isolatedError') {
    connected = true; clearTimeout(wait);
    setStatus('error', 'Error');
    const text = String(data.message);
    // "Invalid time value" / "Invalid Date": a prop that the component reads as a date holds something else.
    const hint = /invalid time value|invalid date/i.test(text) ? '\nA prop the component reads as a date does not hold a valid date. Open Props ({ }) and enter one, for example 2025-03-14.'
      : /time ?zone/i.test(text) ? '\nA prop the component uses as a time zone is not valid. Open Props ({ }) and enter one, for example Europe/Oslo.'
      : /locale|language tag/i.test(text) ? '\nA prop the component uses as a locale is not valid. Open Props ({ }) and enter one, for example nb-NO.'
      : /currency/i.test(text) ? '\nA prop the component uses as a currency is not valid. Open Props ({ }) and enter a code, for example NOK.'
      : applied ? '' : '\nIf it needs a provider, export a wrapper from react-atlas.preview.tsx in the project root.';
    showError(text + hint);
  } else if (data.type === 'rendered') {
    if (data.empty) setStatus('warning', 'Nothing visible', 'Rendered, but nothing is visible. It may return null, only run effects, or need other props.');
  } else if (data.type === 'callback' && typeof data.name === 'string') {
    const top = data.name.split(/[.[]/)[0];
    calls.set(top, (calls.get(top) ?? 0) + 1);
    clearTimeout(flash);
    setStatus('live', `${data.name}() called`);
    flash = setTimeout(() => setStatus('live', edited ? 'Live · edited props' : 'Live', LIVE_HINT), 1500);
    const span = [...fieldsEl.querySelectorAll('.field')].find(row => row.querySelector('.field-name')?.textContent === top)?.querySelector('.callback');
    if (span) span.textContent = `ƒ called ×${calls.get(top)}`;
  }
}

window.addEventListener('message', event => {
  if (frame && event.source === frame.contentWindow) {
    if (!url || event.origin !== new URL(url).origin || event.data?.channel !== channel) return;
    fromFrame(event.data);
    return;
  }
  const data = event.data;
  if (!data || data.channel) return;
  if (data.type === 'detached') {
    clearFrame();
    nameEl.textContent = 'Live Preview';
    setStatus('idle', 'In its own window');
    showMessage('Live Preview is open in its own window or editor tab.', { label: 'Move back here', title: 'Close the separate window and show Live Preview in this panel again', run: () => vscode.postMessage({ type: 'attach' }) });
    return;
  }
  if (data.type === 'follow') { showFollow(data.mode); return; }
  if (data.type === 'status') {
    clearFrame();
    setStatus('idle', 'Waiting', data.message);
    const action = data.action;
    showMessage(data.message, action && typeof action.label === 'string' ? {
      label: action.label, title: action.title,
      run: () => vscode.postMessage({ type: 'statusAction', kind: action.kind, config: action.config }),
    } : undefined);
    return;
  }
  if (data.type !== 'target') return;
  const pageless = data.page === 'none';
  nameEl.textContent = data.name + (pageless ? ' · no page' : '');
  nameEl.title = [
    data.id + (typeof data.route === 'string' ? `\nRendered at route ${data.route}` : ''),
    data.editing ? `Editing ${data.editing.name}: outlined in red where it renders` : '',
    pageless ? 'No page renders this component, so it is shown on its own.' : '',
  ].filter(Boolean).join('\n');
  const editing = data.editing && typeof data.editing.id === 'string' ? data.editing as Outline : undefined;
  if (data.url === url && frame) { setOutline(editing); return; }
  clearFrame();
  outline = editing;
  hiddenOutline = '';
  message.hidden = true;
  setStatus('connecting', 'Loading…');
  url = data.url;
  frame = document.createElement('iframe');
  // A label, not a title: a title shows as a tooltip wherever the pointer rests on the preview.
  frame.setAttribute('aria-label', `${data.name} preview`);
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  frame.src = url;
  stage.prepend(frame);
  fitFrame();
  wait = setTimeout(() => {
    if (!connected) setStatus('error', 'Not connected', 'The preview did not connect. Check the Vite server, or press Reconnect.');
  }, 15000);
});

// ---------- Preview or Variants ----------

const viewsEl = $('views');
const viewButtons = [...viewsEl.querySelectorAll<HTMLButtonElement>('[data-view]')];
const variantSelect = $<HTMLSelectElement>('variant');
const viewsSeparator = $('views-separator');
const valueLabel = (value: unknown) => typeof value === 'string' ? value : String(value);
function sendView() { post({ type: 'view', view: { mode: axes.length ? view : 'single', axis: axisIndex } }); }
function setView(next: View) {
  view = next;
  persist();
  renderViews();
  if (connected) sendView();
}
/** Shows one variant in Preview: it becomes the prop's value in the props, so the inspector shows it too. */
function pickVariant(prop: string, value: string | number | undefined) {
  if (!applied) return;
  const next = clone(applied);
  if (value === undefined) delete next[prop]; else next[prop] = value;
  if (!dirty()) draft = clone(next); else if (value === undefined) delete draft[prop]; else draft[prop] = value;
  post({ type: 'setProps', props: next });
}
/** The switch only appears when the component has variants; the select picks the variant (Preview) or the axis (Variants). */
function renderViews() {
  const has = axes.length > 0 && connected;
  viewsEl.hidden = variantSelect.hidden = viewsSeparator.hidden = !has;
  if (!has) return;
  const axis = axes[Math.min(axisIndex, axes.length - 1)];
  for (const button of viewButtons) {
    const on = button.dataset.view === view;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  viewButtons.find(button => button.dataset.view === 'grid')!.textContent = `Variants (${axis.values.length})`;
  const options: HTMLOptionElement[] = [];
  if (view === 'grid') {
    // Several props with variants: choose which one the cards vary.
    for (const [index, each] of axes.entries()) options.push(new Option(`by ${each.prop} (${each.values.length})`, String(index), false, index === axisIndex));
    variantSelect.hidden = axes.length < 2;
    variantSelect.title = 'The prop the variant cards vary';
  } else {
    const current = applied?.[axis.prop];
    const fallback = axis.default !== undefined ? `Default (${valueLabel(axis.default)})` : 'Default';
    options.push(new Option(`${axis.prop}: ${fallback}`, '', false, current === undefined));
    for (const value of axis.values) options.push(new Option(`${axis.prop}: ${valueLabel(value)}`, JSON.stringify(value), false, current === value));
    variantSelect.title = `The ${axis.prop} shown in Preview. It is set in the props, so you can still edit everything else.`;
  }
  variantSelect.replaceChildren(...options);
}
variantSelect.addEventListener('change', () => {
  if (view === 'grid') { axisIndex = Number(variantSelect.value) || 0; renderViews(); sendView(); return; }
  const axis = axes[Math.min(axisIndex, axes.length - 1)];
  if (axis) pickVariant(axis.prop, variantSelect.value ? JSON.parse(variantSelect.value) : undefined);
});
for (const button of viewButtons) button.addEventListener('click', () => setView(button.dataset.view as View));
viewsEl.addEventListener('keydown', event => {
  const key = (event as KeyboardEvent).key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
  const next = viewButtons.find(button => button.getAttribute('aria-checked') !== 'true');
  next?.focus();
  next?.click();
});

// ---------- Follow mode ----------

const followButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-follow]')];
function showFollow(mode: string) {
  for (const button of followButtons) {
    const on = button.dataset.follow === mode;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
}
for (const button of followButtons) button.addEventListener('click', () => {
  showFollow(button.dataset.follow!);
  vscode.postMessage({ type: 'follow', mode: button.dataset.follow });
});
document.querySelector('.follow')!.addEventListener('keydown', event => {
  const key = (event as KeyboardEvent).key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
  const index = followButtons.findIndex(button => button.getAttribute('aria-checked') === 'true');
  const next = followButtons[(index + (key === 'ArrowRight' ? 1 : followButtons.length - 1)) % followButtons.length];
  next.focus();
  next.click();
});

// ---------- Screen size ----------

const screenButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-screen]')];
const zoomEl = $('zoom');
/**
 * Desktop and Mobile give the frame the screen's width, so media queries and breakpoints apply as on that
 * screen. It zooms out only as far as the rendered component needs to fit: a full-width header shrinks to
 * the panel, a button keeps its size. A component that fits is shown at 100%, centered when the whole
 * screen fits too.
 */
function fitFrame() {
  for (const button of screenButtons) {
    const on = button.dataset.screen === screen;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  stage.classList.toggle('screen', screen !== 'fit' && !!frame);
  if (!frame) { zoomEl.hidden = true; return; }
  if (screen === 'fit') {
    frame.style.width = frame.style.height = frame.style.transform = frame.style.marginLeft = '';
    zoomEl.hidden = true;
    return;
  }
  const screenWidth = SCREEN_WIDTH[screen];
  const available = stage.clientWidth;
  const needed = Math.min(screenWidth, contentWidth || screenWidth);
  const scale = Math.min(1, available / needed);
  frame.style.width = screenWidth + 'px';
  frame.style.height = stage.clientHeight / scale + 'px';
  frame.style.transform = scale < 1 ? `scale(${scale})` : '';
  frame.style.marginLeft = screenWidth * scale <= available ? (available - screenWidth * scale) / 2 + 'px' : '0';
  zoomEl.hidden = false;
  zoomEl.textContent = scale < 1 ? `${Math.round(scale * 100)}%` : '100%';
  zoomEl.title = `${screen === 'desktop' ? 'Desktop' : 'Mobile'}: ${screenWidth} px wide` + (scale < 1 ? `, zoomed out to ${Math.round(scale * 100)}% so the component fits` : ', at full size');
}
function setScreen(next: Screen) {
  screen = next;
  persist();
  fitFrame();
}
for (const button of screenButtons) button.addEventListener('click', () => setScreen(button.dataset.screen as Screen));
document.querySelector('.screens')!.addEventListener('keydown', event => {
  const key = (event as KeyboardEvent).key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
  const index = screenButtons.findIndex(button => button.getAttribute('aria-checked') === 'true');
  const next = screenButtons[(index + (key === 'ArrowRight' ? 1 : screenButtons.length - 1)) % screenButtons.length];
  next.focus();
  next.click();
});
new ResizeObserver(() => fitFrame()).observe(stage);

$('reload').addEventListener('click', () => {
  clearFrame();
  setStatus('connecting', 'Reconnecting…');
  vscode.postMessage({ type: 'retry' });
});
$('error-close').addEventListener('click', () => showError());

installTooltips();
showFollow('smart');
layout();
renderInspector();
setStatus('idle', 'Waiting', 'Choose a React component in the editor.');
showMessage('Choose a React component in the editor.');
vscode.postMessage({ type: 'ready' });
