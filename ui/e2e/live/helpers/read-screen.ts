import type { Owner, Place, ScreenText } from './screen-language';

/**
 * Every visible text of the page with its owner. Runs IN the page, so it takes
 * the places as an argument and closes over nothing.
 */
export function readScreen(places: readonly Place[]): ScreenText[] {
  const ownerOf = (start: Element): Owner => {
    for (let el: Element | null = start; el; el = el.parentElement) {
      // The later row wins on one element, so a label inside a field row can be
      // named after the row.
      for (let i = places.length - 1; i >= 0; i -= 1) if (el.matches(places[i].selector)) return places[i].owner;
    }
    return 'interface';
  };
  const seen = (el: Element) => {
    const box = el.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const found: ScreenText[] = [];
  const add = (el: Element, raw: string | null) => {
    const text = (raw ?? '').replace(/\s+/g, ' ').trim();
    if (text && seen(el)) found.push({ text, owner: ownerOf(el), frame: el.closest('[data-sidebar], [data-testid="console-sidebar-frame"]') !== null });
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (el && !el.closest('script, style, noscript')) add(el, walker.currentNode.textContent);
  }
  for (const name of ['placeholder', 'title', 'aria-label', 'alt']) {
    for (const el of document.querySelectorAll(`[${name}]`)) add(el, el.getAttribute(name));
  }
  return found;
}
