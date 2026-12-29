/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record dialog's initial focus (objectui#13130).
 *
 * Radix's focus scope focuses the first tabbable element of a dialog the
 * moment its content mounts. `ModalForm` opens before its body exists: the
 * object schema (and, on edit, the record) are read after the dialog opens,
 * the field widgets are `React.lazy`, and the footer is drawn only once the
 * load ends. At mount the one tabbable element was the Close button, so a
 * Create/Edit dialog opened on Close and stayed there once the fields came.
 *
 * So the dialog's `onOpenAutoFocus` takes the decision itself: the first
 * editable field if one is already drawn, else the dialog element (Radix
 * gives it `tabIndex={-1}`, and screen readers announce it by its title).
 * In the second case a `MutationObserver` waits for the body, and moves focus
 * to the first editable field when it lands — only while focus is still on
 * the dialog element, so a control the user reached in the meantime keeps it.
 *
 * Lives here, with the host of `MobileDialogContent`, and not in the
 * Shadcn-synced `ui/` primitives (objectui AGENTS.md §5 #7): it is this
 * host's body that loads late, so it is this host that knows to wait.
 *
 * The record form's other half is here too: where focus goes when the form
 * closes ({@link useRecordFormFocus}, objectstack#44279).
 */

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';

/**
 * A control inside a field row. The same selector the form renderer's
 * `revealField` uses to put focus inside a `[data-field]` row (the row
 * `FormItem` draws for every field).
 */
const FIELD_CONTROL_SELECTOR =
  'input:not([type="hidden"]), select, textarea, button, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * Ancestors that take a control out of reach. The form renderer keeps every
 * tab panel mounted (`forceMount`) and hides an inactive one by class, not by
 * attribute, so the inactive panel is named here.
 */
const UNREACHABLE_ANCESTOR_SELECTOR =
  '[hidden], [inert], [aria-hidden="true"], fieldset[disabled], [role="tabpanel"][data-state="inactive"]';

function isEditableControl(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled === true) return false;
  if ((el as HTMLInputElement).readOnly === true) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.getAttribute('aria-readonly') === 'true') return false;
  if (el.tabIndex < 0) return false;
  return el.closest(UNREACHABLE_ANCESTOR_SELECTOR) === null;
}

/**
 * The first control, in document order, that a user can edit in the first
 * field row that has one. `null` while no field row is drawn (the body is
 * loading) or when every field is read-only (a view-mode form).
 */
export function findFirstEditableField(root: ParentNode): HTMLElement | null {
  for (const row of Array.from(root.querySelectorAll<HTMLElement>('[data-field]'))) {
    for (const control of Array.from(row.querySelectorAll<HTMLElement>(FIELD_CONTROL_SELECTOR))) {
      if (isEditableControl(control)) return control;
    }
  }
  return null;
}

/**
 * The row the form draws for field `name` (`[data-field]`, `FormItem`), or
 * `null` while it is not drawn.
 */
function fieldRow(root: ParentNode, name: string): HTMLElement | null {
  for (const row of Array.from(root.querySelectorAll<HTMLElement>('[data-field]'))) {
    if (row.getAttribute('data-field') === name) return row;
  }
  return null;
}

/**
 * Focus the control of field `name` under `root`, scrolled to the middle of
 * its scroll container (objectstack#40011: a record page row's "Edit in form"
 * opens the form at that field). True only when focus really moved there.
 */
export function focusNamedField(root: HTMLElement, name: string): boolean {
  const row = fieldRow(root, name);
  if (!row) return false;
  for (const control of Array.from(row.querySelectorAll<HTMLElement>(FIELD_CONTROL_SELECTOR))) {
    if (!isEditableControl(control)) continue;
    control.focus({ preventScroll: true });
    if (control.ownerDocument.activeElement !== control) return false;
    row.scrollIntoView?.({ block: 'center' });
    return true;
  }
  return false;
}

/**
 * Where a form opening at field `name` puts focus now: `'done'` once that
 * field has it; `'wait'` while its row is drawn but its control is not yet
 * reachable (a lazy widget still loading); `'first'` when the form draws
 * fields but not that one (not on this form, or hidden by a rule), so the
 * first editable field takes it as it would with no name.
 */
function focusTarget(root: HTMLElement, name: string | undefined): 'done' | 'wait' | 'first' {
  if (!name) return 'first';
  if (focusNamedField(root, name)) return 'done';
  return fieldRow(root, name) ? 'wait' : 'first';
}

/**
 * Focus the first editable field under `root`. True only when focus really
 * moved there: an element hidden by layout (a suspended subtree React keeps
 * with `display: none`) refuses focus in a browser, and the caller keeps
 * waiting instead of reading that as done.
 */
export function focusFirstEditableField(root: HTMLElement): boolean {
  const control = findFirstEditableField(root);
  if (!control) return false;
  control.focus({ preventScroll: true });
  return control.ownerDocument.activeElement === control;
}

/**
 * The `onOpenAutoFocus` / `onCloseAutoFocus` pair for a dialog content whose
 * body loads after it opens. Pass both to the dialog content; the observer the
 * open handler may start is stopped on close, on the next open and on unmount.
 * The close half returns focus nowhere: a dialog that is not a record form
 * brings its own return.
 */
export function useInitialFieldFocus(focusField?: string): {
  onOpenAutoFocus: (event: Event) => void;
  onCloseAutoFocus: (event: Event) => void;
} {
  // The field the dialog opens at (objectstack#40011), read when it opens.
  const focusFieldRef = useRef(focusField);
  useLayoutEffect(() => {
    focusFieldRef.current = focusField;
  }, [focusField]);
  // The live watch's disconnect. Everything below reaches it through this
  // ref, so no correctness rests on the identity of a memoised callback
  // (objectui AGENTS.md §5 #10): Radix reads both handlers through its own
  // callback ref, and the unmount cleanup keys on nothing.
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    // Here and not only in a form: the console's action param dialog is on the
    // page before the first form's code is loaded, so the press that opens that
    // first form is heard too.
    listenForPresses(document);
    return () => {
      stopRef.current?.();
      stopRef.current = null;
    };
  }, []);

  return useMemo(() => {
    const stop = () => {
      stopRef.current?.();
      stopRef.current = null;
    };

    const onOpenAutoFocus = (event: Event) => {
      stop();
      const content = event.currentTarget as HTMLElement | null;
      if (!content || typeof content.focus !== 'function') return; // Radix's default stays
      // Radix would focus the first tabbable element now; while the body
      // loads, that is the Close button.
      event.preventDefault();
      const name = focusFieldRef.current;
      // Opened at a named field: that field, once its control is drawn; the
      // first editable field only when the form draws no row for it.
      const settle = (): boolean => {
        const target = focusTarget(content, name);
        if (target === 'done') return true;
        if (target === 'wait') return false;
        return focusFirstEditableField(content);
      };
      if (settle()) return;
      content.focus({ preventScroll: true });

      const doc = content.ownerDocument;
      const view = doc.defaultView;
      if (!view || typeof view.MutationObserver !== 'function') return;
      const observer = new view.MutationObserver(() => {
        // The user has moved focus (Tab to Close, a click): theirs to keep.
        if (doc.activeElement !== content) {
          stop();
          return;
        }
        if (settle()) stop();
      });
      observer.observe(content, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          'disabled',
          'readonly',
          'hidden',
          'inert',
          'style',
          'tabindex',
          'data-state',
          'aria-disabled',
          'aria-readonly',
          'aria-hidden',
        ],
      });
      stopRef.current = () => observer.disconnect();
    };

    // Only stops the watch; Radix still returns focus to the dialog's trigger.
    const onCloseAutoFocus = () => stop();

    return { onOpenAutoFocus, onCloseAutoFocus };
  }, []);
}

/**
 * Where focus goes when a record form's dialog or drawer closes: back to the
 * control that opened it (objectstack#44279).
 *
 * The form has no trigger of its own, so Radix has nothing to return to and
 * focus would fall to the page body. The opener is the control the user
 * pressed, a menu's or popover's button for a press inside one; with no recent
 * press, whatever holds focus as the form is asked to open. The press comes
 * first because the form can open well after it, once its code and the page's
 * reads are in: the control may have lost focus by then, and Safari never
 * focuses a clicked button.
 *
 * An opener that is gone by the time the form closes is looked for again (the
 * console draws the whole page anew when a session's first form opens, the same
 * button included), and otherwise replaced by its nearest neighbour
 * ({@link focusNeighbour}).
 *
 * A form whose save leads somewhere returns nothing: a dialog that opened since
 * (the new record's drawer), another page, or a control that took focus is
 * where the user is now.
 *
 * ⚠️ The third half of one rule. An authored `dialog`, `sheet` or `alert-dialog`
 * is `components/src/renderers/overlay/trigger-return-focus.ts`; the console's
 * action dialogs are `app-shell/src/views/actionDialogReturnFocus.ts`. Neither
 * is exported to this package. All three keep the same neighbour rule.
 */

const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';

/** A Radix menu or popover: every one of them is drawn inside this wrapper. */
const POPUP_SELECTOR = '[data-radix-popper-content-wrapper]';

/** What a press can land on. */
const PRESSED_CONTROL_SELECTOR = 'button, a[href], input, select, textarea, [role="button"], [role="menuitem"], [tabindex]';

/** What Tab stops at. The inactive members of a roving group (`tabindex="-1"`) are not stops. */
const TAB_STOP_SELECTOR = ['a[href]', 'button', 'input', 'select', 'textarea', '[tabindex]:not([data-radix-focus-guard])']
  .map((selector) => `${selector}:not([tabindex="-1"])`)
  .join(', ');

/** How recent a press must be to count as the one that opened the form. */
const PRESS_WINDOW_MS = 10_000;

/** An opener and the page around it, read while it is still there. */
interface Opening {
  opener: HTMLElement;
  /** The opener's containers, innermost first, up to its own dialog or the page body. */
  scopes: Element[];
  /** The page's tab stops, in document order, and the opener at its place among them. */
  stops: HTMLElement[];
  /** The dialogs already open. */
  dialogs: Element[];
  pathname: string;
  /** For an opener inside a dialog: that dialog's own trigger, which is left when the dialog closes too (a phone's lookup sheet). */
  outer: Opening | null;
}

/** What the last press opened, if it opened anything, and when. */
let lastPress: { opening: Opening; at: number } | null = null;
let listening = false;

function recordPress(event: Event): void {
  // Tab and the arrows move on from the opener; they open nothing.
  if (event.type === 'keydown' && !['Enter', ' '].includes((event as KeyboardEvent).key)) return;
  const target = event.target as Element | null;
  const control = target && typeof target.closest === 'function' ? target.closest<HTMLElement>(PRESSED_CONTROL_SELECTOR) : null;
  const opening = control && readOpening(control);
  lastPress = opening ? { opening, at: Date.now() } : null;
}

/** Listens once per document, in the capture phase, so no handler can hide a press. */
function listenForPresses(doc: Document): void {
  if (listening) return;
  listening = true;
  doc.addEventListener('pointerdown', recordPress, true);
  doc.addEventListener('keydown', recordPress, true);
}

/** `control`, or the button of the menu or popover it is in, which closes as the form opens. */
function resolveOpener(control: HTMLElement): HTMLElement | null {
  const doc = control.ownerDocument;
  let current = control;
  // A submenu is walked out one button at a time; the bound only guards a menu that names itself.
  for (let depth = 0; depth < 8; depth += 1) {
    const popup = current.closest(POPUP_SELECTOR)?.firstElementChild;
    if (!popup) return current;
    const button =
      doc.querySelector<HTMLElement>(`[aria-controls="${popup.id}"]`) ??
      doc.getElementById(popup.getAttribute('aria-labelledby') ?? '');
    if (!button) return null;
    current = button;
  }
  return null;
}

function readOpening(control: HTMLElement): Opening | null {
  const opener = resolveOpener(control);
  if (!opener) return null;
  const doc = opener.ownerDocument;
  const dialog = opener.closest(DIALOG_SELECTOR);
  const trigger = dialog?.id ? doc.querySelector<HTMLElement>(`[aria-controls="${dialog.id}"]`) : null;
  const scopes: Element[] = [];
  for (let el = opener.parentElement; el && el !== doc.documentElement; el = el.parentElement) {
    scopes.push(el);
    if (el === dialog) break;
  }
  return {
    opener,
    scopes,
    // A clicked grid cell (`tabindex="-1"`) is an opener and no tab stop.
    stops: Array.from(doc.querySelectorAll<HTMLElement>(PRESSED_CONTROL_SELECTOR)).filter((el) => el === opener || el.matches(TAB_STOP_SELECTOR)),
    dialogs: Array.from(doc.querySelectorAll(DIALOG_SELECTOR)),
    pathname: doc.location.pathname,
    outer: trigger && !dialog?.contains(trigger) ? readOpening(trigger) : null,
  };
}

/** The element that holds focus, or `null` while focus is on the page itself. */
function focused(doc: Document): HTMLElement | null {
  const active = doc.activeElement as HTMLElement | null;
  return active === doc.body || active === doc.documentElement ? null : active;
}

/** What opened the form that is asked to open now; `null` when it opened by itself. */
function currentOpening(doc: Document): Opening | null {
  const active = focused(doc);
  const pressed = lastPress && Date.now() - lastPress.at <= PRESS_WINDOW_MS ? lastPress.opening : null;
  if (pressed && (pressed.opener.isConnected || !active)) return pressed;
  return active && readOpening(active);
}

function takeFocus(el: HTMLElement): boolean {
  el.focus({ preventScroll: true });
  return el.ownerDocument.activeElement === el;
}

/**
 * The opener drawn anew: the control with its name, at its place among the
 * controls of that name. `null` when there are more or fewer of them now; then
 * the opener itself is gone, and its place may be another record's.
 */
function redrawn({ opener, stops }: Opening): HTMLElement | null {
  const name = (el: HTMLElement) => `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent}`;
  const wanted = name(opener);
  const then = stops.filter((el) => name(el) === wanted);
  const now = Array.from(opener.ownerDocument.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR)).filter((el) => name(el) === wanted);
  return now.length === then.length ? (now[then.indexOf(opener)] ?? null) : null;
}

/**
 * Focuses the nearest control that is left around an opener. The innermost
 * container that survives and still has a control decides: first a control that
 * stood after the opener, then one that stood before it, then the first one
 * drawn there since.
 */
function focusNeighbour({ opener, scopes, stops }: Opening): void {
  const at = stops.indexOf(opener);
  const neighbours = [...stops.slice(at + 1), ...stops.slice(0, at).reverse()];
  for (const scope of scopes) {
    if (!scope.isConnected) continue;
    const left = [...neighbours.filter((el) => scope.contains(el)), ...scope.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR)];
    if (left.some(takeFocus)) return;
  }
}

function returnFocus(opening: Opening): void {
  const { opener, scopes, dialogs, pathname, outer } = opening;
  if (outer && !scopes[scopes.length - 1]?.isConnected) return returnFocus(outer);
  const doc = opener.ownerDocument;
  if (doc.location.pathname !== pathname || focused(doc)) return;
  const opened = Array.from(doc.querySelectorAll(DIALOG_SELECTOR));
  if (opened.some((el) => el.getAttribute('data-state') !== 'closed' && !dialogs.includes(el))) return;
  const target = opener.isConnected ? opener : redrawn(opening);
  if (!target || !takeFocus(target)) focusNeighbour(opening);
}

/**
 * The focus of a record form's dialog or drawer, both ways: it opens on its
 * first editable field ({@link useInitialFieldFocus}) and closes back onto the
 * control that opened it. `open` is the form's own open state.
 */
export function useRecordFormFocus(open: boolean, focusField?: string): ReturnType<typeof useInitialFieldFocus> {
  const { onOpenAutoFocus, onCloseAutoFocus: stopWatch } = useInitialFieldFocus(focusField);
  const openingRef = useRef<Opening | null>(null);

  // A layout effect runs before Radix's focus scope mounts (the portal draws
  // the content one commit later), so focus has not moved into the form yet.
  useLayoutEffect(() => {
    if (open) openingRef.current = currentOpening(document);
  }, [open]);

  const onCloseAutoFocus = (event: Event) => {
    stopWatch(event);
    const opening = openingRef.current;
    openingRef.current = null;
    if (!opening) return; // It opened by itself: Radix's default stays.
    event.preventDefault();
    returnFocus(opening);
  };

  return { onOpenAutoFocus, onCloseAutoFocus };
}

/**
 * Focus field `name` under `root` once its control is drawn, for a form that
 * is not a dialog (the full-page record form, objectstack#40011). Watches the
 * form as it loads and stops when the field has focus, when the person has
 * put focus somewhere themselves, or after `timeoutMs`. Returns the stop.
 */
export function watchNamedFieldFocus(root: HTMLElement, name: string, timeoutMs = 10_000): () => void {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  const untouched = () => doc.activeElement === null || doc.activeElement === doc.body;
  if (focusNamedField(root, name) || !view || typeof view.MutationObserver !== 'function') return () => {};
  const observer = new view.MutationObserver(() => {
    if (!untouched() || focusNamedField(root, name)) stop();
  });
  const timer = view.setTimeout(() => stop(), timeoutMs);
  function stop() {
    observer.disconnect();
    view?.clearTimeout(timer);
  }
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'readonly', 'hidden', 'inert', 'style', 'tabindex', 'data-state', 'aria-disabled', 'aria-readonly', 'aria-hidden'],
  });
  return stop;
}
