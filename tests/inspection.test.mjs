import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const bridge = readFileSync(new URL('../runtime/bridge.js', import.meta.url), 'utf8');

function browser(platform = 'MacIntel', embedded = false) {
  const listeners = new Map();
  function listen(type, handler) {
    const handlers = listeners.get(type) ?? [];
    handlers.push(handler); listeners.set(type, handlers);
  }
  class Element {
    style = {};
    attributes = {};
    children = [];
    isConnected = true;
    parentElement = null;
    setAttribute(key, value) { this.attributes[key] = value; }
    getAttribute(key) { return this.attributes[key] ?? null; }
    appendChild(child) { this.children.push(child); child.parentElement = this; child.isConnected = true; }
    contains(child) { return this.children.includes(child); }
    closest() { return this.getAttribute('data-ra-id') ? this : this.parentElement?.closest(); }
    getBoundingClientRect() { return { left: 10, top: 20, width: 100, height: 50 }; }
    scrollIntoView() {}
    getClientRects() { return [this.getBoundingClientRect()]; }
  }
  const component = new Element();
  component.setAttribute('data-ra-id', 'src/Hero.tsx#Hero');
  component.setAttribute('data-ra-source', 'vscode://file/tmp/src/Hero.tsx:7:17');
  component.setAttribute('data-ra-element', 'vscode://file/tmp/src/Hero.tsx:12:5');
  const body = new Element();
  const document = {
    body, documentElement: body, readyState: 'complete', hidden: false,
    createElement: () => { const el = new Element(); el.isConnected = false; return el; },
    createElementNS: () => new Element(),
    querySelectorAll: () => [component],
    elementFromPoint: () => component,
    addEventListener: listen,
  };
  const messages = [];
  let previewTick;
  const window = { addEventListener: listen, location: { href: 'http://localhost:5173/' } };
  window.parent = embedded ? { postMessage: data => messages.push(data) } : window;
  vm.runInNewContext(bridge, {
    window, document, navigator: { platform }, Element,
    MutationObserver: class { observe() {} },
    cancelAnimationFrame() {}, requestAnimationFrame: () => 1,
    setInterval: callback => { previewTick = callback; return 1; }, clearInterval() {},
  });
  function fire(type, props = {}) {
    const event = { target: component, clientX: 25, clientY: 25, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false,
      preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...props };
    for (const handler of listeners.get(type) ?? []) handler(event);
    return event;
  }
  return { tick: () => previewTick?.(), fire, window, component, document, messages, overlay: body.children.find(el => el.getAttribute('aria-hidden')), control: body.children.find(el => el.getAttribute('data-ra-control')) };
}

for (const [platform, key] of [['MacIntel', 'altKey'], ['Win32', 'altKey']]) {
  test(`${platform}: modifier hover, source navigation, release and normal clicks`, () => {
    const b = browser(platform);
    b.fire('pointermove');
    assert.equal(b.overlay.style.display, 'none');
    assert.equal(b.fire('click').prevented, undefined);
    b.fire('keydown', { [key]: true });
    assert.equal(b.overlay.style.display, 'block');
    assert.equal(b.overlay.children[0].textContent, 'Hero');
    const click = b.fire('click', { [key]: true });
    assert.equal(click.prevented, true);
    assert.equal(click.stopped, true);
    assert.equal(b.window.location.href, 'vscode://file/tmp/src/Hero.tsx:7:17');
    b.fire('keyup');
    assert.equal(b.overlay.style.display, 'none');
    assert.equal(b.fire('click').prevented, undefined);
    b.fire('pointermove', { [key]: true });
    b.fire('blur');
    assert.equal(b.overlay.style.display, 'none');
  });
}

test('standalone ignores Cmd/Ctrl and leaves unmarked elements and missing source links alone', () => {
  const b = browser();
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    b.fire('pointermove', modifier);
    assert.equal(b.overlay.style.display, 'none');
    assert.equal(b.fire('click', modifier).prevented, undefined);
  }
  assert.equal(b.fire('click', { altKey: true, target: b.document.body }).prevented, undefined);
  b.component.setAttribute('data-ra-source', '');
  assert.equal(b.fire('click', { altKey: true }).prevented, undefined);
});

test('embedded inspector still sends selected component to the extension', () => {
  const b = browser('MacIntel', true);
  b.fire('message', { source: b.window.parent, data: { channel: 'react-atlas-v1', type: 'inspect', enabled: true } });
  assert.equal(b.fire('click').prevented, true);
  assert.equal(b.messages.at(-1).type, 'selected');
  assert.equal(b.messages.at(-1).id, 'src/Hero.tsx#Hero');
  assert.equal(b.window.location.href, 'http://localhost:5173/');
});

test('Option+Shift opens the exact JSX element line and release returns to component mode', () => {
  const b = browser();
  b.fire('pointermove', { altKey: true, shiftKey: true });
  assert.equal(b.overlay.children[0].textContent, 'Hero · JSX line 12');
  assert.equal(b.fire('click', { altKey: true, shiftKey: true }).prevented, true);
  assert.equal(b.window.location.href, 'vscode://file/tmp/src/Hero.tsx:12:5');
  b.fire('keyup', { altKey: true });
  assert.equal(b.overlay.children[0].textContent, 'Hero');
  b.fire('click', { altKey: true });
  assert.equal(b.window.location.href, 'vscode://file/tmp/src/Hero.tsx:7:17');
});

test('the corner icon starts small, expands and collapses, and its button turns inspection off and on', () => {
  const b = browser();
  const [icon, hint, toggle] = b.control.children;
  assert.equal(hint.style.display, 'none');
  assert.equal(toggle.style.display, 'none');
  assert.equal(b.fire('click', { target: icon, altKey: true }).prevented, undefined);
  icon.onclick();
  assert.equal(hint.style.display, 'inline');
  assert.equal(icon.getAttribute('aria-expanded'), 'true');
  toggle.onclick();
  assert.equal(toggle.textContent, 'Off');
  b.fire('pointermove', { altKey: true });
  assert.equal(b.overlay.style.display, 'none');
  assert.equal(b.fire('click', { altKey: true }).prevented, undefined);
  toggle.onclick();
  assert.equal(b.fire('click', { altKey: true }).prevented, true);
  icon.onclick();
  assert.equal(hint.style.display, 'none');
});

test('component preview reports the rendered bounds, follows replacements, and reports missing components', () => {
  const b = browser('MacIntel', true);
  b.fire('message', { source: b.window.parent, data: { channel: 'react-atlas-v1', type: 'preview', id: 'src/Hero.tsx#Hero' } });
  assert.equal(b.messages.at(-1).type, 'previewBounds');
  assert.equal(b.messages.at(-1).found, true);
  assert.equal(b.messages.at(-1).rect.width, 100);
  assert.equal(b.control.style.display, 'none');
  assert.equal(b.fire('click', { altKey: true }).prevented, undefined);
  b.component.getBoundingClientRect = () => ({ left: 30, top: 45, width: 200, height: 80 });
  b.tick();
  assert.equal(b.messages.at(-1).rect.x, 30);
  assert.equal(b.messages.at(-1).rect.width, 200);
  b.component.setAttribute('data-ra-id', 'src/Other.tsx#Other');
  b.tick();
  assert.equal(b.messages.at(-1).found, false);
});
