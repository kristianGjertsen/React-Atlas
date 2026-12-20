// Runs only in the dedicated development preview, never in the user's application entry.
// The VS Code webview owns all tools; this page renders the component and talks over postMessage.
/**
 * The router around the preview. A route element (?route=/companies/:companyId) renders at an example
 * URL for its route, so useParams and nested links have values; anything else gets a plain MemoryRouter.
 */
function routerWrapper(React, Router) {
  const route = new URLSearchParams(window.location.search).get('route');
  const { MemoryRouter, Routes, Route } = Router;
  if (!route || !Routes || !Route) return MemoryRouter;
  return function RoutedPreview({ children }) {
    return React.createElement(MemoryRouter, { initialEntries: [routeExample(route)] },
      React.createElement(Routes, null, React.createElement(Route, { path: route, element: children })));
  };
}
function routeExample(route) {
  const sample = name => /id$/i.test(name) ? '1' : 'example';
  const url = route.replace(/:([A-Za-z0-9_]+)\??/g, (_, name) => sample(name)).replace(/\*/g, '');
  return url.startsWith('/') ? url : '/' + url;
}

function mountPreview(React, createRoot, Selected, generatedProps, Wrapper, target, components = {}, variants = []) {
  const channel = 'react-atlas-v1';
  const container = document.getElementById('ra-component');
  const root = createRoot(container);
  const key = 'ra-preview-props:' + target;
  let props = generatedProps;
  try { const saved = sessionStorage.getItem(key); if (saved) props = JSON.parse(saved); } catch {}
  const emit = (type, data = {}) => window.parent.postMessage({ channel, type, ...data }, '*');
  const report = message => emit('isolatedError', { message: String(message) });

  /**
   * How wide the rendered component is, for the Desktop and Mobile screen sizes: the right edge of what is
   * painted (text, media, controls, and boxes with a background, border or shadow) plus the container's
   * padding. A full-width header counts the whole width; a button or a plain block of text only its own.
   */
  const PAINTED_TAGS = /^(img|svg|video|canvas|input|textarea|select|button|iframe|picture)$/i;
  function paintedWidth() {
    let right = 0;
    const range = document.createRange();
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(), seen = 0; node && seen < 5000; node = walker.nextNode(), seen++) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent.trim()) continue;
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (box.width) right = Math.max(right, box.right);
        continue;
      }
      const box = node.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const style = getComputedStyle(node);
      const border = ['Top', 'Right', 'Bottom', 'Left'].some(side => style['border' + side + 'Style'] !== 'none' && parseFloat(style['border' + side + 'Width']) > 0);
      const background = style.backgroundImage !== 'none' || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor);
      if (PAINTED_TAGS.test(node.tagName) || border || background || style.boxShadow !== 'none') right = Math.max(right, box.right);
    }
    return Math.ceil(right + parseFloat(getComputedStyle(container).paddingRight || '0'));
  }
  let sizeTimer = 0;
  let reportedWidth = -1;
  const reportSize = () => {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      const width = paintedWidth();
      if (width !== reportedWidth) { reportedWidth = width; emit('contentSize', { width }); }
    }, 120);
  };
  new ResizeObserver(reportSize).observe(container);
  new MutationObserver(reportSize).observe(container, { childList: true, subtree: true, attributes: true, characterData: true });
  window.addEventListener('resize', reportSize);

  // Components props refer to: loaded before the first render. Anything missing renders as a placeholder.
  const loaded = {};
  const ready = Promise.all(Object.entries(components).map(async ([id, load]) => {
    try { const component = await load(); if (component) loaded[id] = component; }
    catch (err) { console.warn('[React Atlas] Could not import ' + id + ':', err); }
  }));
  const placeholders = new Map();
  /**
   * A stand-in for a component prop. 'function' is a plain function, so it also works as a render prop.
   * Otherwise it takes a ref, and its handle answers DOM properties and treats any other method as a no-op,
   * so `iconRef.current?.startAnimation()` keeps working.
   */
  function placeholder(label, kind) {
    const key = kind + ':' + label;
    if (placeholders.has(key)) return placeholders.get(key);
    const box = (props, ref) => {
      const size = typeof props?.size === 'number' || typeof props?.size === 'string' ? props.size : '1em';
      return React.createElement('span', { ref, 'data-ra-placeholder': label, title: label + ': placeholder component in Live Preview', style: {
        display: 'inline-block', width: size, height: size, minWidth: 8, minHeight: 8, boxSizing: 'border-box',
        border: '1px dashed currentColor', borderRadius: 3, opacity: .55, verticalAlign: 'middle',
      } });
    };
    const component = kind === 'function' ? props => box(props) : React.forwardRef((props, ref) => {
      const element = React.useRef(null);
      React.useImperativeHandle(ref, () => new Proxy({}, { get(_, name) {
        if (typeof name === 'symbol' || name === 'then') return undefined;
        const node = element.current;
        if (node && name in node) { const value = node[name]; return typeof value === 'function' ? value.bind(node) : value; }
        return () => {};
      } }), []);
      return box(props, element);
    });
    component.displayName = 'Placeholder(' + label + ')';
    placeholders.set(key, component);
    return component;
  }

  function materialize(value, path) {
    if (value && typeof value === 'object' && typeof value.__ra_component === 'string' && Object.keys(value).length === 1)
      return loaded[value.__ra_component] ?? placeholder(path || 'component', value.__ra_component === 'placeholder:function' ? 'function' : 'element');
    if (value && typeof value === 'object' && value.__ra_callback === true && Object.keys(value).length === 1)
      return (...args) => emit('callback', { name: path, args: args.length });
    if (value && typeof value === 'object' && typeof value.__ra_date === 'string' && Object.keys(value).length === 1) return new Date(value.__ra_date);
    if (Array.isArray(value)) return value.map((item, i) => materialize(item, path + '[' + i + ']'));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, item]) => [k, materialize(item, path ? path + '.' + k : k)]));
    return value;
  }
  class Boundary extends React.Component {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    componentDidCatch(err) { report(err?.message || err); }
    render() { return this.state.failed ? null : this.props.children; }
  }
  // ---------- Outline of the component open in the editor ----------
  // Drawn in its own fixed layer above the page, so the component's layout is never touched.
  let outline = null;
  const layer = document.createElement('div');
  layer.setAttribute('data-ra-outline', '');
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  const red = '#f14c4c';
  function instancesOf(id) {
    // The outermost elements each instance renders: inner elements of the same component are skipped.
    return [...document.querySelectorAll('[data-ra-id]')].filter(el => {
      if (el.getAttribute('data-ra-id') !== id || layer.contains(el)) return false;
      for (let parent = el.parentElement; parent; parent = parent.parentElement) if (parent.getAttribute('data-ra-id') === id) return false;
      return true;
    });
  }
  function drawOutline() {
    const boxes = outline ? instancesOf(outline.id).map(el => el.getBoundingClientRect()).filter(box => box.width > 0 || box.height > 0) : [];
    if (!boxes.length) { layer.replaceChildren(); layer.remove(); return; }
    const frames = boxes.map(box => {
      const frame = document.createElement('div');
      frame.style.cssText = `position:fixed;box-sizing:border-box;border:2px solid ${red};border-radius:2px;pointer-events:none;` +
        `left:${box.left - 2}px;top:${box.top - 2}px;width:${box.width + 4}px;height:${box.height + 4}px`;
      return frame;
    });
    const first = boxes[0];
    const label = document.createElement('div');
    const above = first.top >= 24;
    label.style.cssText = `position:fixed;left:${Math.max(0, first.left - 2)}px;top:${above ? first.top - 22 : first.top + 2}px;display:flex;align-items:center;gap:6px;` +
      `height:20px;padding:0 4px 0 6px;background:${red};color:#fff;font:11px/20px -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;` +
      `border-radius:${above ? '3px 3px 0 0' : '0 0 3px 0'};pointer-events:auto;white-space:nowrap;max-width:calc(100vw - 8px)`;
    const name = document.createElement('span');
    name.textContent = outline.label + (boxes.length > 1 ? ' · ' + boxes.length + ' places' : '');
    name.title = outline.title;
    name.style.cssText = 'overflow:hidden;text-overflow:ellipsis';
    const hide = document.createElement('button');
    hide.type = 'button';
    hide.textContent = 'Hide outline';
    hide.title = 'Hide this outline. It comes back when you open another component in the editor.';
    hide.style.cssText = 'all:unset;cursor:pointer;padding:0 6px;border-radius:2px;background:rgba(255,255,255,.2);line-height:16px;font:inherit';
    hide.addEventListener('click', event => {
      event.stopPropagation();
      emit('outlineHidden', { id: outline.id });
      outline = null;
      watchOutline();
      drawOutline();
    });
    label.append(name, hide);
    layer.replaceChildren(...frames, label);
    if (!layer.isConnected) document.body.append(layer);
  }
  let pendingDraw = 0;
  const scheduleOutline = () => { if (outline && !pendingDraw) pendingDraw = requestAnimationFrame(() => { pendingDraw = 0; drawOutline(); }); };
  // The page is watched only while an outline is shown: animated pages cost nothing otherwise.
  const watcher = new MutationObserver(records => { if (records.some(record => !layer.contains(record.target))) scheduleOutline(); });
  let ticking = 0;
  function watchOutline() {
    if (outline && !ticking) {
      watcher.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
      window.addEventListener('resize', scheduleOutline);
      window.addEventListener('scroll', scheduleOutline, true);
      ticking = setInterval(scheduleOutline, 500); // animations and transitions move things without mutations
    } else if (!outline && ticking) {
      watcher.disconnect();
      window.removeEventListener('resize', scheduleOutline);
      window.removeEventListener('scroll', scheduleOutline, true);
      clearInterval(ticking);
      ticking = 0;
      cancelAnimationFrame(pendingDraw);
      pendingDraw = 0;
    }
  }

  // ---------- Option-click opens the source, as in the browser ----------
  // Option (Alt): the component under the pointer; + Shift: the exact element and its JSX line.
  const hover = document.createElement('div');
  hover.setAttribute('aria-hidden', 'true');
  hover.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;display:none;box-sizing:border-box;border:2px solid #3983ff;background:rgba(57,131,255,.07)';
  const hoverLabel = document.createElement('span');
  hoverLabel.style.cssText = "position:absolute;left:-2px;bottom:100%;background:#2563eb;color:#fff;font:11px/18px -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif;padding:0 6px;white-space:nowrap;border-radius:3px 3px 0 0";
  hover.append(hoverLabel);
  let pointer = null;
  const markerAt = target => target instanceof Element && !layer.contains(target) && !hover.contains(target) ? target.closest('[data-ra-id]') : null;
  const ownerRoot = el => { const id = el.getAttribute('data-ra-id'); for (let p = el.parentElement; p; p = p.parentElement) if (p.getAttribute('data-ra-id') === id) el = p; return el; };
  function showHover(event) {
    const marker = event.altKey && pointer ? markerAt(document.elementFromPoint(pointer.x, pointer.y)) : null;
    const el = marker && (event.shiftKey ? marker : ownerRoot(marker));
    const box = el?.getBoundingClientRect();
    if (!box || (!box.width && !box.height)) { hover.style.display = 'none'; return; }
    const line = event.shiftKey ? el.getAttribute('data-ra-element')?.match(/:(\d+):\d+$/)?.[1] : '';
    hoverLabel.textContent = el.getAttribute('data-ra-id').split('#').pop() + (line ? ' · JSX line ' + line : '') + ' · click to open';
    hoverLabel.style.bottom = box.top >= 20 ? '100%' : 'auto';
    hoverLabel.style.top = box.top >= 20 ? 'auto' : '0';
    Object.assign(hover.style, { display: 'block', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
    if (!hover.isConnected) document.body.append(hover);
  }
  document.addEventListener('pointermove', event => { pointer = { x: event.clientX, y: event.clientY }; showHover(event); }, true);
  window.addEventListener('keydown', showHover, true);
  window.addEventListener('keyup', showHover, true);
  document.documentElement.addEventListener('pointerleave', () => { pointer = null; hover.style.display = 'none'; });
  window.addEventListener('blur', () => { hover.style.display = 'none'; });
  // No text selection or link default while Option-clicking.
  document.addEventListener('pointerdown', event => { if (event.altKey && markerAt(event.target)) event.preventDefault(); }, true);
  document.addEventListener('click', event => {
    const marker = event.altKey ? markerAt(event.target) : null;
    const source = marker?.getAttribute(event.shiftKey ? 'data-ra-element' : 'data-ra-source');
    if (!source || !source.startsWith('vscode://file/')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    hover.style.display = 'none';
    emit('openSource', { url: source });
  }, true);

  // ---------- Variants: one card per value of a variant prop, laid out to fit ----------
  // view.mode 'single' renders the component once; 'grid' renders every value of variants[view.axis].
  const viewKey = 'ra-preview-view:' + target;
  let view = { mode: 'single', axis: 0 };
  try { const saved = JSON.parse(sessionStorage.getItem(viewKey) || 'null'); if (saved && (saved.mode === 'single' || saved.mode === 'grid')) view = { mode: saved.mode, axis: Number(saved.axis) || 0 }; } catch {}
  const GAP = 12;
  const CHROME = 34; // card padding and border around the component
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif";
  // Inline styles with neutral, translucent colors: the app's CSS and light or dark backgrounds both stay readable.
  const cardStyle = { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, padding: 16, boxSizing: 'border-box', borderRadius: 10,
    border: '1px solid rgba(127,127,127,.28)', background: 'rgba(127,127,127,.06)', font: '13px/1.4 ' + font };
  const headStyle = { display: 'flex', alignItems: 'center', gap: 8, minHeight: 20 };
  const titleStyle = { flex: 1, minWidth: 0, fontWeight: 600, opacity: .85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
  const pickStyle = { all: 'unset', cursor: 'pointer', width: 20, height: 20, display: 'grid', placeItems: 'center', borderRadius: 4, opacity: .6, font: '13px/1 ' + font };
  const bodyStyle = { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 56, minWidth: 0 };
  const codeStyle = { font: '11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace', opacity: .6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
  const titleOf = (axis, value) => typeof value === 'string' ? value.charAt(0).toUpperCase() + value.slice(1) : axis.prop + ' ' + value;
  const codeOf = (axis, value) => axis.prop + '=' + (typeof value === 'string' ? JSON.stringify(value) : '{' + value + '}');
  /** A failing variant shows its error in its card; the others keep rendering. */
  class CardBoundary extends React.Component {
    state = { error: null };
    static getDerivedStateFromError(error) { return { error }; }
    render() {
      return this.state.error ? React.createElement('span', { style: { color: '#e5484d', font: '12px/1.4 ' + font } }, String(this.state.error?.message || this.state.error)) : this.props.children;
    }
  }
  /**
   * Columns from the widest variant's natural width: buttons sit side by side, wide inputs get the full width.
   * Rows are balanced, so four cards that fit three across become 2 × 2.
   */
  function columnsFor(grid, count) {
    const contents = [...grid.querySelectorAll('[data-ra-variant-content]')];
    for (const el of contents) el.style.maxWidth = 'none';
    const natural = Math.max(0, ...contents.map(el => el.getBoundingClientRect().width));
    for (const el of contents) el.style.maxWidth = '100%';
    const available = grid.clientWidth;
    const min = Math.min(available, Math.max(200, natural + CHROME));
    const fit = Math.max(1, Math.floor((available + GAP) / (min + GAP)));
    const rows = Math.ceil(count / Math.min(fit, count));
    return Math.ceil(count / rows);
  }
  function VariantGrid({ axis, props }) {
    const ref = React.useRef(null);
    const [columns, setColumns] = React.useState(1);
    React.useLayoutEffect(() => {
      const grid = ref.current;
      if (!grid) return;
      const measure = () => setColumns(columnsFor(grid, axis.values.length));
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(grid);
      const late = setTimeout(measure, 400); // fonts, images and lazy content
      return () => { observer.disconnect(); clearTimeout(late); };
    }, [axis, props]);
    return React.createElement('div', { ref, 'data-ra-variants': axis.prop, style: { display: 'grid', gap: GAP, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } },
      axis.values.map(value => React.createElement('section', { key: String(value), 'data-ra-variant': String(value), style: cardStyle },
        React.createElement('div', { style: headStyle },
          React.createElement('span', { style: titleStyle, title: codeOf(axis, value) }, titleOf(axis, value)),
          React.createElement('button', { type: 'button', style: pickStyle, title: 'Show only this variant', 'aria-label': 'Show only ' + titleOf(axis, value),
            onClick: () => emit('variantPick', { prop: axis.prop, value }) }, '\u2197')),
        React.createElement('div', { style: bodyStyle },
          React.createElement('div', { 'data-ra-variant-content': '', style: { width: 'max-content', maxWidth: '100%', minWidth: 0 } },
            React.createElement(CardBoundary, null, React.createElement(React.Suspense, { fallback: null },
              React.createElement(Selected, materialize({ ...props, [axis.prop]: value }, '')))))),
        React.createElement('code', { style: codeStyle }, codeOf(axis, value)))));
  }

  let revision = 0;
  function render() {
    if (!props || typeof props !== 'object' || Array.isArray(props)) throw new Error('Props must be a JSON object.');
    const axis = view.mode === 'grid' ? variants[view.axis] ?? variants[0] : undefined;
    const element = axis ? React.createElement(VariantGrid, { axis, props }) : React.createElement(Selected, materialize(props, ''));
    const tree = Wrapper ? React.createElement(Wrapper, null, element) : element;
    const current = ++revision;
    root.render(React.createElement(Boundary, { key: current }, React.createElement(React.Suspense, { fallback: null }, tree)));
    emit('isolatedReady', { props, generated: generatedProps, edited: props !== generatedProps, variants, view: axis ? view : { mode: 'single', axis: view.axis } });
    scheduleOutline();
    setTimeout(() => {
      scheduleOutline();
      if (current !== revision) return;
      const empty = !container.textContent.trim() && !container.querySelector('img,svg,canvas,video,input,textarea,select,iframe,button,[data-ra-placeholder]');
      emit('rendered', { empty });
    }, 600);
  }
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.data?.channel !== channel) return;
    try {
      if (event.data.type === 'setProps') {
        props = event.data.props;
        render();
        try { sessionStorage.setItem(key, JSON.stringify(props)); } catch {}
      }
      if (event.data.type === 'outline') {
        const value = event.data.outline;
        outline = value && typeof value.id === 'string' ? { id: value.id, label: String(value.label ?? value.id), title: String(value.title ?? value.id) } : null;
        watchOutline();
        drawOutline();
      }
      if (event.data.type === 'view') {
        const next = event.data.view;
        view = { mode: next?.mode === 'grid' && variants.length ? 'grid' : 'single', axis: Math.min(Math.max(0, Number(next?.axis) || 0), Math.max(0, variants.length - 1)) };
        try { sessionStorage.setItem(viewKey, JSON.stringify(view)); } catch {}
        render();
      }
      if (event.data.type === 'resetProps') {
        props = generatedProps;
        try { sessionStorage.removeItem(key); } catch {}
        render();
      }
    } catch (err) { report(err?.message || err); }
  });
  window.addEventListener('error', event => report(event.message));
  window.addEventListener('unhandledrejection', event => report(event.reason?.message || event.reason));
  ready.then(() => { try { render(); } catch (err) { report(err?.message || err); } });
}
