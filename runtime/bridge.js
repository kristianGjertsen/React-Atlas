// Runs only in the development browser, not in the extension host.
(() => {
  if (window.__componentExplorerActive) return;
  window.__componentExplorerActive = true;
  const embedded = window.parent !== window;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  let modifier = false;
  let exact = false;
  let enabled = true;
  try { enabled = sessionStorage.getItem('component-explorer-enabled') !== 'false'; } catch {}
  let pointer = null;
  const channel = 'component-explorer-v1';
  let inspector = false;
  let selected = '';
  let hovered = null;
  let scheduled = 0;
  let lastInventory = '';
  let previewId = '';
  let previewTimer;
  let previewElement;
  let lastBounds = '';
  function reportPreview() {
    if (!previewId) return;
    const el = rootsFor(previewId)[0];
    if (el && el !== previewElement) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    previewElement = el;
    const rect = el?.getBoundingClientRect();
    const data = { id: previewId, found: Boolean(rect?.width && rect?.height), rect: rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null };
    const value = JSON.stringify(data);
    if (value !== lastBounds) { lastBounds = value; emit('previewBounds', data); }
  }
  const overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  Object.assign(overlay.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483646', display: 'none', border: '2px solid #3983ff', background: 'rgba(57,131,255,.07)', boxSizing: 'border-box' });
  const label = document.createElement('span');
  Object.assign(label.style, { position: 'absolute', top: '0', left: '0', background: '#2563eb', color: '#fff', font: '11px system-ui', padding: '4px 7px', whiteSpace: 'nowrap' });
  overlay.appendChild(label);
  const control = document.createElement('button');
  control.type = 'button';
  control.setAttribute('data-ce-control', 'true');
  Object.assign(control.style, {
    all: 'initial', position: 'fixed', top: '8px', left: '8px', zIndex: '2147483647',
    padding: '7px 10px', border: '1px solid #526078', borderRadius: '6px',
    background: '#172033', color: '#fff', font: '11px/1.4 system-ui, sans-serif',
    cursor: 'pointer', boxShadow: '0 2px 8px #0003', pointerEvents: 'auto',
  });
  function updateControl() {
    const key = isMac ? 'Option' : 'Alt';
    control.textContent = enabled ? `Inspector on · ${key} + click · + Shift: element` : 'Inspector off · click to enable';
    control.setAttribute('aria-pressed', String(enabled));
    control.setAttribute('aria-label', enabled ? 'Turn component inspection off' : 'Turn component inspection on');
    control.title = `Toggle inspection. ${key}-click: component definition. ${key}+Shift-click: element JSX line.`;
  }
  control.onclick = () => {
    enabled = !enabled;
    try { sessionStorage.setItem('component-explorer-enabled', String(enabled)); } catch {}
    hovered = null; selected = ''; updateControl(); redraw();
  };
  function mount() {
    if (!overlay.isConnected) document.body?.appendChild(overlay);
    if (!control.isConnected) document.body?.appendChild(control);
  }
  function emit(type, data = {}) { if (embedded) window.parent.postMessage({ channel, type, ...data }, '*'); }
  function markers() { return [...document.querySelectorAll('[data-ce-id]')]; }
  function rootsFor(id) {
    return markers().filter(el => el.getAttribute('data-ce-id') === id && !hasOwnerAncestor(el, id) && el.getClientRects().length);
  }
  function hasOwnerAncestor(el, id) {
    for (let p = el.parentElement; p; p = p.parentElement) if (p.getAttribute('data-ce-id') === id) return true;
    return false;
  }
  function markerFor(target) { return target instanceof Element && target !== control && !control.contains(target) ? target.closest('[data-ce-id]') : null; }
  function ownerRoot(el) {
    const id = el.getAttribute('data-ce-id');
    for (let p = el.parentElement; p; p = p.parentElement) if (p.getAttribute('data-ce-id') === id) el = p;
    return el;
  }
  function mark(el, quiet = false) {
    mount();
    if (!enabled || !el || !el.isConnected) { overlay.style.display = 'none'; return; }
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) { overlay.style.display = 'none'; return; }
    const id = el.getAttribute('data-ce-id');
    const name = id?.split('#').at(-1) || '';
    const location = el.getAttribute('data-ce-element')?.match(/:(\d+):\d+$/)?.[1];
    label.textContent = name + (exact && location ? ' · JSX line ' + location : '');
    Object.assign(overlay.style, { display: 'block', left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px', borderColor: quiet ? '#7c9fe8' : '#3983ff' });
  }
  function redraw() { mark(hovered || (embedded ? rootsFor(selected)[0] : null), Boolean(hovered)); }
  function inventory() {
    const ids = [...new Set(markers().map(el => el.getAttribute('data-ce-id')).filter(Boolean))];
    const value = JSON.stringify(ids);
    if (value !== lastInventory) { lastInventory = value; emit('inventory', { ids }); }
  }
  function schedule() {
    cancelAnimationFrame(scheduled);
    scheduled = requestAnimationFrame(() => {
      if (enabled && pointer && (modifier || inspector)) updateHover(document.elementFromPoint(pointer.x, pointer.y), true);
      else redraw();
      inventory(); reportPreview();
    });
  }
  window.addEventListener('message', event => {
    if (!embedded || event.source !== window.parent || event.data?.channel !== channel) return;
    const data = event.data;
    if (data.type === 'preview' && typeof data.id === 'string') {
      previewId = data.id; lastBounds = ''; previewElement = undefined;
      enabled = false; inspector = false; hovered = null; selected = '';
      control.style.display = 'none'; overlay.style.display = 'none';
      clearInterval(previewTimer);
      previewTimer = setInterval(reportPreview, 250);
      reportPreview();
    }
    if (data.type === 'handshake') { lastInventory = ''; emit('ready'); inventory(); }
    if (data.type === 'inspect') { inspector = Boolean(data.enabled); hovered = null; redraw(); }
    if (data.type === 'focus' && typeof data.id === 'string') {
      selected = data.id; hovered = null;
      const el = rootsFor(selected)[0];
      if (el && data.scroll) el.scrollIntoView({ block: 'center', behavior: 'instant' });
      redraw();
      emit('focused', { id: selected, found: Boolean(el) });
    }
    if (data.type === 'clear') { selected = ''; hovered = null; redraw(); }
  });
  function modifierHeld(event) { return event.altKey; }
  function inspecting(event) { return enabled && (modifierHeld(event) || (embedded && inspector)); }
  function updateHover(target, active) {
    const el = active ? markerFor(target) : null;
    hovered = el ? (exact ? el : ownerRoot(el)) : null;
    redraw();
  }
  document.addEventListener('pointermove', event => {
    pointer = { x: event.clientX, y: event.clientY };
    modifier = modifierHeld(event);
    exact = modifier && event.shiftKey;
    updateHover(event.target, inspecting(event));
  }, true);
  document.addEventListener('pointerleave', event => {
    if (event.target !== document.documentElement && event.target !== document) return;
    pointer = null; hovered = null; redraw();
  }, true);
  function onKey(event) {
    modifier = modifierHeld(event);
    exact = modifier && event.shiftKey;
    updateHover(pointer && document.elementFromPoint(pointer.x, pointer.y), inspecting(event));
  }
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  function resetHover() { modifier = false; exact = false; pointer = null; hovered = null; redraw(); }
  window.addEventListener('blur', resetHover);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetHover(); });
  document.addEventListener('click', event => {
    if (!inspecting(event)) return;
    const el = markerFor(event.target);
    if (!el) return;
    const openElement = modifierHeld(event) && event.shiftKey;
    const source = el.getAttribute(openElement ? 'data-ce-element' : 'data-ce-source');
    if ((!embedded || openElement) && !source?.startsWith('vscode://file/')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (embedded && !openElement) {
      selected = el.getAttribute('data-ce-id') || '';
      hovered = null;
      mark(ownerRoot(el));
      emit('selected', { id: selected });
    } else {
      // The user gesture opens VS Code through its registered URL handler.
      window.location.href = source;
    }
  }, true);
  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('pagehide', () => clearInterval(previewTimer));
  function start() {
    updateControl(); mount();
    const observer = new MutationObserver(records => {
      // Ignore changes caused by our own overlay.
      if (records.some(r => r.target !== overlay && !overlay.contains(r.target) && r.target !== control && !control.contains(r.target))) schedule();
    });
    if (document.body) observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ce-id', 'class', 'style'] });
    emit('ready'); inventory();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
