/**
 * Where focus goes when an action dialog closes: back to the control that
 * opened it.
 *
 * The console opens its action dialogs (param, confirm, result) from a
 * runner, not from a Radix `DialogTrigger`, so Radix's own return target is
 * whatever held focus when the content mounted. Four openers defeat that:
 *
 * - A row menu item. The menu closes as the action starts, so the item is
 *   gone by the time the dialog closes. The opener is the menu's trigger,
 *   which the menu names in `aria-labelledby`.
 * - An action button. It is disabled while its action runs, so a browser
 *   blurs it before the dialog opens (focus is on `body` then), and it still
 *   refuses focus when the dialog closes, before the run settles. The opener
 *   is then the control the user last activated, and focus waits for it to
 *   come back, as long as the user has not put focus somewhere else meanwhile.
 * - A dialog that hands over to the next one (a param dialog whose run ends
 *   in a result dialog). The next dialog returns to the first one's opener.
 *   So does the next content of one dialog, when it changes shape while open.
 * - A control in a popover or a sheet that closes as the dialog opens (the
 *   view switcher's Rename). It leaves with its popup, so the opener is the
 *   control the popup was opened from.
 *
 * An opener that is gone when the dialog closes is replaced by its nearest
 * neighbour ({@link focusNeighbour}).
 *
 * The hook is the `onCloseAutoFocus` half only; when it has no opener, Radix's
 * default stays.
 *
 * ⚠️ An authored `dialog`, `sheet` or `alert-dialog` has its own trigger;
 * `components/src/renderers/overlay/trigger-return-focus.ts` is their half,
 * and that package cannot import from this one. A record form's dialog or
 * drawer is `plugin-form/src/initialFieldFocus.ts`. The three keep the same
 * neighbour rule.
 */

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

/** How long a closed dialog waits for a disabled opener to come back. */
const RETURN_FOCUS_WAIT_MS = 10_000;

/** How recent an activation must be to count as the opener of a dialog opening on `body`. */
const ACTIVATION_WINDOW_MS = 10_000;

const CONTROL_SELECTOR = 'button, a[href], input, select, textarea, [role="button"], [role="menuitem"], [tabindex]';

/** What Tab stops at. The inactive members of a roving group (`tabindex="-1"`) are not stops. */
const TAB_STOP_SELECTOR = ['a[href]', 'button', 'input', 'select', 'textarea', '[tabindex]:not([data-radix-focus-guard])']
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(', ');

/** The opener each open action dialog returns to, by its content element. */
const openers = new WeakMap<Element, HTMLElement>();

/** What stood around each opener as its dialog opened, for a close that finds the opener gone. */
const surroundings = new WeakMap<
  HTMLElement,
  {
    /** The opener's containers, innermost first, up to the page body. */
    scopes: Element[];
    /** The page's other tab stops: those after the opener, then those before it, nearest first. */
    neighbours: HTMLElement[];
  }
>();

/**
 * The last closed dialog's wait for its disabled opener. A dialog that opens
 * while it is pending takes that opener over: focus is on `body` then, and
 * the opener is the control the user started from.
 */
let pendingReturn: { opener: HTMLElement; stop: () => void } | null = null;

/**
 * The control the user last pressed or clicked, already resolved to its
 * opener (a menu item to the menu's trigger), and when. Read only when a
 * dialog opens with focus on `body`.
 */
let lastActivation: { opener: HTMLElement; at: number } | null = null;
let activationListening = false;

/**
 * The control each popover, sheet or dialog was opened from: the last one
 * activated outside it before the first key or press inside. A sheet the host
 * opens by its own state names no trigger, and a popover stops naming one as
 * it closes, so neither can be asked.
 */
const popupOrigins = new WeakMap<Element, HTMLElement>();

function recordActivation(event: Event): void {
  const target = event.target as Element | null;
  const inPage = target && typeof target.closest === 'function' ? target : null;
  const popup = inPage?.closest(DIALOG_SELECTOR);
  if (popup && !popupOrigins.has(popup) && lastActivation && !popup.contains(lastActivation.opener)) {
    popupOrigins.set(popup, lastActivation.opener);
  }
  const control = inPage ? inPage.closest(CONTROL_SELECTOR) : null;
  const opener = control ? resolveFocusOpener(control) : null;
  lastActivation = opener ? { opener, at: Date.now() } : null;
}

/** Listens once per document, in the capture phase, so no handler can hide an activation. */
function listenForActivations(doc: Document): void {
  if (activationListening) return;
  activationListening = true;
  doc.addEventListener('pointerdown', recordActivation, true);
  doc.addEventListener('keydown', recordActivation, true);
}

function isHtmlElement(node: unknown): node is HTMLElement {
  return !!node && (node as Node).nodeType === 1 && typeof (node as HTMLElement).focus === 'function';
}

function focusIsNowhere(doc: Document): boolean {
  const active = doc.activeElement;
  return !active || active === doc.body || active === doc.documentElement;
}

/**
 * `opener`, or, where the popup that held it has closed, the control that
 * popup was opened from. A popup still on the page for its closing animation
 * has closed: it takes the control with it. `null` when nothing is left.
 */
function outsideClosedPopup(opener: HTMLElement): HTMLElement | null {
  // As below, the bound only guards popups that name each other.
  let current: HTMLElement = opener;
  for (let depth = 0; depth < 8; depth += 1) {
    const popup = current.closest(DIALOG_SELECTOR);
    if (current.isConnected && popup?.getAttribute('data-state') !== 'closed') return current;
    const origin = popup ? popupOrigins.get(popup) : undefined;
    if (!origin) break;
    current = origin;
  }
  return opener.isConnected ? opener : null;
}

/**
 * The control to return to for a dialog opening while `active` holds focus.
 * Exported for the pins; `null` means "no opener", and Radix's default stays.
 */
export function resolveFocusOpener(active: Element | null): HTMLElement | null {
  if (!isHtmlElement(active)) return null;
  const doc = active.ownerDocument;
  if (active === doc.body || active === doc.documentElement) {
    const pending = pendingReturn;
    if (pending) {
      pending.stop();
      return pending.opener.isConnected ? pending.opener : null;
    }
    const activation = lastActivation;
    if (!activation || Date.now() - activation.at > ACTIVATION_WINDOW_MS) return null;
    return outsideClosedPopup(activation.opener);
  }
  // Nested menus are walked out one trigger at a time; the bound only guards
  // a menu that names itself.
  let current: HTMLElement = active;
  for (let depth = 0; depth < 8; depth += 1) {
    const dialog = current.closest(DIALOG_SELECTOR);
    const inherited = dialog ? openers.get(dialog) : undefined;
    if (inherited) return inherited;
    const menu = current.closest('[role="menu"]');
    if (!menu) return outsideClosedPopup(current);
    const triggerId = menu.getAttribute('aria-labelledby');
    const trigger = triggerId ? doc.getElementById(triggerId) : null;
    if (!isHtmlElement(trigger)) return null;
    current = trigger;
  }
  return null;
}

function rememberSurroundings(opener: HTMLElement): void {
  const doc = opener.ownerDocument;
  const scopes: Element[] = [];
  for (let el = opener.parentElement; el && el !== doc.documentElement; el = el.parentElement) scopes.push(el);
  const after: HTMLElement[] = [];
  const before: HTMLElement[] = [];
  for (const el of doc.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR)) {
    if (el === opener) continue;
    if (opener.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) after.push(el);
    else before.unshift(el);
  }
  surroundings.set(opener, { scopes, neighbours: [...after, ...before] });
}

/**
 * Focuses the nearest control that is left around an opener that is gone. The
 * innermost container that survives and still has a control decides: first a
 * control that stood after the opener, then one that stood before it, then the
 * first one drawn there since.
 */
function focusNeighbour(opener: HTMLElement): void {
  const around = surroundings.get(opener);
  if (!around) return;
  for (const scope of around.scopes) {
    if (!scope.isConnected) continue;
    const left = [
      ...around.neighbours.filter((el) => scope.contains(el)),
      ...scope.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR),
    ];
    const taken = left.some((el) => {
      el.focus({ preventScroll: true });
      return el.ownerDocument.activeElement === el;
    });
    if (taken) return;
  }
}

/** Focus `opener`, or wait for it to accept focus (see the header). */
function returnFocusTo(opener: HTMLElement): void {
  pendingReturn?.stop();
  const doc = opener.ownerDocument;
  const tryFocus = (): boolean => {
    opener.focus({ preventScroll: true });
    return doc.activeElement === opener;
  };
  if (tryFocus()) return;
  const view = doc.defaultView;
  if (!view || typeof view.MutationObserver !== 'function') return;
  const stop = () => {
    observer.disconnect();
    view.clearTimeout(timer);
    if (pendingReturn?.stop === stop) pendingReturn = null;
  };
  const observer = new view.MutationObserver(() => {
    if (!opener.isConnected || !focusIsNowhere(doc)) {
      stop();
      if (focusIsNowhere(doc)) focusNeighbour(opener);
      return;
    }
    if (tryFocus()) stop();
  });
  observer.observe(opener, {
    attributes: true,
    attributeFilter: ['disabled', 'aria-disabled', 'tabindex', 'hidden', 'inert'],
  });
  // The run may take the opener off the page instead (an action that no longer applies).
  observer.observe(doc.body, { childList: true, subtree: true });
  const timer = view.setTimeout(stop, RETURN_FOCUS_WAIT_MS);
  pendingReturn = { opener, stop };
}

/**
 * Returns the content ref and the `onCloseAutoFocus` handler for one action
 * dialog. `open` is the dialog's own open state: the opener is read when it
 * turns true, before the dialog moves focus inside.
 */
export function useActionDialogReturnFocus(open: boolean): {
  contentRef: (node: HTMLElement | null) => void;
  onCloseAutoFocus: (event: Event) => void;
} {
  const openerRef = useRef<HTMLElement | null>(null);
  const contentNodeRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined') listenForActivations(document);
  }, []);

  // A layout effect runs before Radix's focus scope mounts (the portal draws
  // the content one commit later), so focus is still on the opener here.
  useLayoutEffect(() => {
    if (!open) return;
    const active = typeof document === 'undefined' ? null : document.activeElement;
    const own = contentNodeRef.current;
    const opener = own && active && own.contains(active) ? null : resolveFocusOpener(active);
    openerRef.current = opener;
    if (opener?.isConnected) rememberSurroundings(opener);
    if (own && opener) openers.set(own, opener);
  }, [open]);

  const contentRef = useCallback((node: HTMLElement | null) => {
    contentNodeRef.current = node;
    if (node && openerRef.current) openers.set(node, openerRef.current);
  }, []);

  const onCloseAutoFocus = useCallback((event: Event) => {
    // An open dialog replaced by one of another shape (objectstack#44279): this
    // is the first content leaving, the second one is drawn already, and the
    // opener is still the second one's to return to.
    if (contentNodeRef.current && contentNodeRef.current !== event.currentTarget) {
      event.preventDefault();
      return;
    }
    const opened = openerRef.current;
    openerRef.current = null;
    if (!opened) return;
    // A popover closes once this dialog takes focus from it.
    const opener = outsideClosedPopup(opened) ?? opened;
    event.preventDefault();
    // A dialog that opened after this one holds focus now; it returns to the
    // same opener when it closes.
    const active = opener.ownerDocument.activeElement;
    if (active && !focusIsNowhere(opener.ownerDocument) && active.closest(DIALOG_SELECTOR)) return;
    if (opener.isConnected) returnFocusTo(opener);
    else if (focusIsNowhere(opener.ownerDocument)) focusNeighbour(opener);
  }, []);

  return { contentRef, onCloseAutoFocus };
}
