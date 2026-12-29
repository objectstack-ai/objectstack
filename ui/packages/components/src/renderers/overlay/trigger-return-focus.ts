/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Where focus goes when an authored `dialog`, `sheet` or `alert-dialog`, or
 * any bottom drawer (`custom/focused-drawer-content.tsx`), closes: back to the
 * control that opened it.
 *
 * Radix cancels the browser's own return of focus and focuses the trigger
 * element it was given a ref to. An authored trigger is a `SchemaRenderer`,
 * which hands no ref on, so Radix has none and focus would fall to the page
 * body. The opener is therefore read from the page as the content mounts, when
 * the trigger still names that content in `aria-controls`. Focus alone would
 * not do: a click does not focus a button in every browser, and an overlay
 * that starts open (`defaultOpen`) has nothing focused.
 *
 * An opener that is gone by the time the overlay closes, or that no longer
 * takes focus, is replaced by its nearest neighbour (see
 * {@link focusNeighbour}).
 *
 * ⚠️ The console's action dialogs open from a runner, with no trigger at all;
 * `app-shell/src/views/actionDialogReturnFocus.ts` is their half, and this
 * package cannot import from it. The two keep the same neighbour rule.
 */

/** What Tab stops at. The inactive members of a roving group (`tabindex="-1"`) are not stops. */
const CONTROL_SELECTOR = ['a[href]', 'button', 'input', 'select', 'textarea', '[tabindex]:not([data-radix-focus-guard])']
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(', ');

interface Opening {
  opener: HTMLElement;
  /** The opener's containers, innermost first, up to the page body. */
  scopes: Element[];
  /** The other controls of the page as the overlay opened: those after the opener, then those before it, nearest first. */
  neighbours: HTMLElement[];
}

/** The opening of each mounted overlay, by its content element. */
const openings = new WeakMap<Element, Opening>();

function takeFocus(element: HTMLElement): boolean {
  element.focus({ preventScroll: true });
  return element.ownerDocument.activeElement === element;
}

/**
 * A menu closes as its item opens the overlay, so the item is gone when the
 * overlay closes. The opener is the menu's own trigger, which the menu names in
 * `aria-labelledby`; a submenu's trigger is an item of the menu around it.
 */
function outOfMenu(control: HTMLElement): HTMLElement {
  const menu = control.closest('[role="menu"]');
  const trigger = control.ownerDocument.getElementById(menu?.getAttribute('aria-labelledby') ?? '');
  return trigger && !menu?.contains(trigger) ? outOfMenu(trigger) : control;
}

/** The trigger that names this content, or the control inside it that holds focus; else whatever holds focus on the page. */
function findOpener(content: HTMLElement, active: HTMLElement | null): HTMLElement | null {
  const doc = content.ownerDocument;
  const held = active && active !== doc.body && active !== doc.documentElement && !content.contains(active) ? outOfMenu(active) : null;
  const trigger = content.id ? doc.querySelector<HTMLElement>(`[aria-controls="${content.id}"]`) : null;
  if (!trigger || (held && trigger.contains(held))) return held;
  // A trigger that only wraps its controls (a `flex` of two buttons) takes no focus itself.
  return trigger.matches(CONTROL_SELECTOR) ? trigger : (trigger.querySelector<HTMLElement>(CONTROL_SELECTOR) ?? held);
}

/**
 * Focuses the nearest control that is left around an opener. The innermost
 * container that survives and still has a control decides: first a control that
 * stood after the opener, then one that stood before it, then the first one
 * drawn there since.
 */
function focusNeighbour({ scopes, neighbours }: Opening): void {
  for (const scope of scopes) {
    if (!scope.isConnected) continue;
    const left = [...neighbours.filter((el) => scope.contains(el)), ...scope.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)];
    if (left.some(takeFocus)) return;
  }
}

/** Reads the opener of the overlay this content belongs to. `active` is what held focus as the content was drawn. */
export function rememberOpener(content: HTMLElement | null, active = document.activeElement as HTMLElement | null): void {
  // The same element attaches twice under StrictMode; the first reading stands.
  if (!content || openings.has(content)) return;
  const opener = findOpener(content, active);
  if (!opener) return;
  const scopes: Element[] = [];
  for (let el = opener.parentElement; el && el !== el.ownerDocument.documentElement; el = el.parentElement) scopes.push(el);
  const after: HTMLElement[] = [];
  const before: HTMLElement[] = [];
  for (const el of content.ownerDocument.querySelectorAll<HTMLElement>(CONTROL_SELECTOR)) {
    if (el === opener) continue;
    if (opener.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) after.push(el);
    else before.unshift(el);
  }
  openings.set(content, { opener, scopes, neighbours: [...after, ...before] });
}

/** The `onCloseAutoFocus` of an overlay whose opener {@link rememberOpener} read. */
export function returnFocus(event: Event): void {
  const opening = openings.get(event.target as Element);
  // No opener: the overlay opened by itself, and Radix's default stays.
  if (!opening) return;
  event.preventDefault();
  const doc = opening.opener.ownerDocument;
  const active = doc.activeElement;
  // Someone put focus somewhere else meanwhile (a click outside a non-modal
  // overlay, an overlay that opened after this one, the overlay around this one
  // closing with it): it stays there.
  if (active && active !== doc.body && active !== doc.documentElement) return;
  if (!opening.opener.isConnected || !takeFocus(opening.opener)) focusNeighbour(opening);
}

/** Spread on the content element of an overlay that has its own trigger. */
export const triggerReturnFocus = {
  ref: (content: HTMLElement | null) => rememberOpener(content),
  onCloseAutoFocus: returnFocus,
};
