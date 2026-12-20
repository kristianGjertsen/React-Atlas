/**
 * Hover text for every element with a `title`, shown quickly in VS Code's hover style. Webviews do not show
 * native title tooltips reliably, so the title is moved aside while hovering and restored afterwards.
 * Also shown for keyboard focus.
 */
export function installTooltips() {
  const tip = document.createElement('div');
  tip.className = 'ce-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function hide() {
    clearTimeout(timer);
    if (target && target.dataset.ceTitle !== undefined) {
      if (!target.hasAttribute('title')) target.setAttribute('title', target.dataset.ceTitle);
      delete target.dataset.ceTitle;
    }
    target = null;
    tip.hidden = true;
  }
  function show(element: HTMLElement, text: string) {
    tip.textContent = text;
    tip.hidden = false;
    const box = element.getBoundingClientRect();
    const width = tip.offsetWidth, height = tip.offsetHeight;
    let left = Math.min(Math.max(4, box.left + box.width / 2 - width / 2), window.innerWidth - width - 4);
    let top = box.bottom + 6;
    if (top + height > window.innerHeight - 4) top = Math.max(4, box.top - height - 6);
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }
  function begin(element: HTMLElement | null, delay: number) {
    if (element === target) return;
    hide();
    const text = element?.getAttribute('title') ?? element?.dataset.ceTitle;
    if (!element || !text) return;
    target = element;
    element.dataset.ceTitle = text;
    element.removeAttribute('title');
    timer = setTimeout(() => { if (target === element) show(element, text); }, delay);
  }
  const titled = (node: EventTarget | null) => (node instanceof Element ? node.closest<HTMLElement>('[title],[data-ce-title]') : null);

  document.addEventListener('pointerover', event => begin(titled(event.target), 400));
  document.addEventListener('pointerout', event => { if (target && !target.contains(event.relatedTarget as Node | null)) hide(); });
  document.addEventListener('focusin', event => { const element = titled(event.target); if (element?.matches(':focus-visible')) begin(element, 0); });
  document.addEventListener('focusout', hide);
  for (const type of ['pointerdown', 'wheel', 'keydown', 'blur']) window.addEventListener(type, hide, true);
}
