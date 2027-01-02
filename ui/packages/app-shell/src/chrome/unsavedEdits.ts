// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Unsaved edits — the one place that answers "does the page on screen hold
 * edits that leaving would drop?", and the guard every departure goes through
 * (objectui#13231).
 *
 * A page that keeps edits in component state registers them here while it
 * holds them ({@link useRegisterUnsavedEdits}), with the question it wants
 * asked. While anything is registered the seam guards every departure it can
 * see:
 *
 * - **Tab close / reload / a document load** — one `beforeunload` listener,
 *   the browser's own "Leave site?" prompt.
 * - **An in-app link** — one capture-phase `click` listener on the document,
 *   which runs before the router's own handler on the root. `useBlocker` is
 *   not available: it needs a data router, and the console mounts
 *   `BrowserRouter`.
 * - **A departure the shell or the page starts from a button** — the header's
 *   help, avatar and app menus, the workspace switcher, a sidebar entry's
 *   Design, the go-home shortcut, a page's own crumb. Those call `navigate()`
 *   (or reload the document) from a menu item, which no link listener sees, so
 *   each one goes through {@link confirmUnsavedLeave}.
 * - **A link the page follows itself** (an authored `a` block runs its address
 *   as an action): the click asks, and {@link confirmUnsavedLeaveTo} takes that
 *   answer for the same address, so one departure asks once
 *   (objectstack#45197).
 * - **A button above an open form dialog** (a toast's): the dialog registers
 *   nothing here, so {@link confirmLeaveOverDialog} asks the page as a reload
 *   would (objectstack#47369).
 *
 * The listeners are installed while at least one page is registered or saving,
 * and removed the moment the last one goes clean (a save, a discard) or
 * unmounts.
 *
 * A save under way holds a departure as well ({@link useRegisterSaveUnderWay}),
 * from a button, from a link to another page and from Back / Forward: the
 * departure goes on once the save has landed, and a refusal is asked about with
 * the page still there.
 *
 * ## Why a module store, not a React context
 *
 * The same reason as `advertisedShortcuts` and `assistantBus`: the pages that
 * register and the shell chrome that asks sit on different branches of the
 * tree, and the answer must reach the header without a provider threaded
 * through every layout and every host.
 *
 * ## Why the native `confirm`, not an in-app dialog
 *
 * An in-app dialog is asynchronous, so the link guard would have to cancel
 * every click and later re-navigate on the user's behalf. Each way of doing
 * that is fragile here: re-dispatching the click on the stored anchor is the
 * synthetic-trigger shape ADR-0054 C1 bans; `navigate(anchor.href)` has to
 * strip the router basename a host's injected `<base href>` sets (or it
 * doubles the prefix), drops the link's own `onClick`, `replace` and `state`,
 * and turns a plain same-origin anchor's document load into an SPA push. A
 * synchronous `confirm` needs none of it: on OK the click simply continues.
 *
 * A link pressed over a save under way cannot be answered within its click
 * (objectstack#48452), so there the same link is pressed again once the save
 * has landed. That is the user's own press of that control, late, not a second
 * trigger for somebody else's command, which is what ADR-0054 C1 bans; and the
 * link keeps its `onClick`, `replace`, `state` and document load.
 *
 * ## What it does not see
 *
 * Browser Back / Forward (`popstate`) out of a page whose edits are unsaved
 * with no save under way: `BrowserRouter` offers no hook to veto it, and the
 * history workarounds are not worth their cost. A record form over a page is
 * the exception ({@link useAskBeforeBack}): it has a history entry of its own
 * and the page under it stays. Nor a departure a component starts with
 * `navigate()` without going through {@link confirmUnsavedLeave}. Nor a tab
 * close or a reload over a save under way.
 *
 * @module
 */

import { createContext, useCallback, useContext, useEffect, useRef } from 'react';

interface Registration {
  /** The question asked before this page's edits are dropped, already translated. */
  readonly message: string;
  /** They are held by the record a pane shows, not by the page under it ({@link HeldByPaneContext}). */
  readonly inPane?: boolean;
  /**
   * The in-app addresses a link may open without dropping these edits: a
   * holder that outlives the page (the shell's design mode, which keeps its
   * changes from page to page of one app) names the pages it keeps them on.
   * So does a page whose open item is in the query (Studio's permission set and
   * position pages): the path alone does not say which item an address opens.
   * Absent, every other path drops them, and this one keeps them.
   */
  readonly keeps?: (url: URL) => boolean;
  /**
   * Another tab of the same item drops these edits too: they live in the open
   * tab, not in the item's page ({@link confirmUnsavedTabSwitch}). Absent, the
   * page keeps them from tab to tab and a tab switch asks nothing.
   */
  readonly heldByTab?: boolean;
}

/** How a registration is made: see {@link Registration.keeps}. */
export interface UnsavedEditsOptions {
  readonly keeps?: (url: URL) => boolean;
  readonly heldByTab?: boolean;
  readonly inPane?: boolean;
}

/**
 * Whether the caller is drawn by a record pane. Closing a pane keeps the page
 * under it, so a way out of the pane alone asks only about what the pane holds.
 */
export const HeldByPaneContext = createContext(false);

/** What a departure drops, for the question it asks. */
export interface LeaveScope {
  /** Only what a pane holds: the page under it stays. */
  readonly paneOnly?: boolean;
}

/** In registration order: the last one is the page shown most recently. */
const registrations = new Set<Registration>();

/** A save whose outcome is not known yet, and the history entry it was started on. */
interface SaveUnderWay {
  readonly message: string;
  readonly inPane: boolean;
  /** The router's index of the entry ({@link entryIndex}). */
  readonly index: number | undefined;
  readonly pathname: string;
}

/**
 * Saves under way (objectstack#48187). They ask nothing: most land. But a
 * departure waits for them, because a refusal that arrives after it has nowhere
 * to be shown.
 */
const savesUnderWay = new Set<SaveUnderWay>();

/** The departure that waits for a save: the last one pressed. */
let waitingToLeave: { readonly resume: () => void; readonly timer: ReturnType<typeof setTimeout> } | null = null;

/** How long a departure waits for a save to answer before it asks. */
const SAVE_WAIT_MS = 10_000;

/**
 * A departure the user has already agreed to is under way, so the
 * `beforeunload` prompt must not ask a second time — an organization switch
 * asks first, then reloads the document (objectui#13231). Set only for the
 * span of that departure's own `go`.
 */
let leaveConfirmed = false;

/**
 * The address a link's click was just allowed to leave for, and the page it was
 * asked on: what {@link confirmUnsavedLeaveTo} need not ask again. It ends with
 * the next click, once it is used, and once the page is another one.
 */
let allowedByClick: { readonly to: string; readonly from: string } | null = null;

/** A link that waited for a save is being pressed again: its click has its answer. */
let pressingAgain = false;

/**
 * An in-app address, read from the app's root whether or not it is written with
 * a leading slash (an authored page writes `apps/<app>/<object>`), or `null`
 * when it is none. Neither the page's own address nor the host's `<base>` takes
 * part: the page that follows its own link does not read them either.
 */
function appAddress(address: string): string | null {
  try {
    return new URL(address, window.location.origin).href;
  } catch {
    return null;
  }
}

/**
 * The question of the most recent registration that `url` would drop, every one
 * when no `url`; of a pane alone, only the ones it holds. `samePath`: a link on the path already shown, which only a
 * registration that says so ({@link Registration.keeps}) would lose edits to.
 */
function latestMessage(url?: URL, samePath = false, scope?: LeaveScope): string | undefined {
  let message: string | undefined;
  for (const registration of registrations) {
    if (scope?.paneOnly && !registration.inPane) continue;
    if (url && (registration.keeps?.(url) ?? samePath)) continue;
    message = registration.message;
  }
  return message;
}

/** The link a click landed on, if any. */
function linkOf(e: MouseEvent): HTMLAnchorElement | null {
  const target = e.target instanceof Element ? e.target : null;
  return (target?.closest('a[href]') as HTMLAnchorElement | null | undefined) ?? null;
}

/**
 * The page a click on the document would take the user to, in this app, or
 * `null` when it stays. Mirrors what the router itself skips: a modified or non-primary click
 * (new tab / window), a link that opens elsewhere or downloads, a link to
 * another origin (the `beforeunload` prompt covers that one), and a link to the
 * address already shown. A link that changes only the query is returned: the
 * open item can be in it (objectstack#46596).
 */
function leavesThisPage(e: MouseEvent): URL | null {
  if (e.defaultPrevented) return null;
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const anchor = linkOf(e);
  if (!anchor) return null;
  if (anchor.target && anchor.target !== '_self') return null;
  if (anchor.hasAttribute('download')) return null;
  try {
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin) return null;
    if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
    return url;
  } catch {
    return null;
  }
}

function onBeforeUnload(e: BeforeUnloadEvent): void {
  if (registrations.size === 0 || leaveConfirmed) return;
  e.preventDefault();
  // Chrome shows the prompt only when `returnValue` is set as well.
  e.returnValue = '';
}

function onDocumentClick(e: MouseEvent): void {
  allowedByClick = null;
  const url = leavesThisPage(e);
  if (!url) return;
  const link = linkOf(e)!;
  const samePath = url.pathname === window.location.pathname;
  const message = pressingAgain ? undefined : latestMessage(url, samePath);
  if (pressingAgain || (message !== undefined && window.confirm(message))) {
    // As the link is written, not as the browser resolves it: see `appAddress`.
    const to = appAddress(link.getAttribute('href') ?? '');
    allowedByClick = to === null ? null : { to, from: window.location.href };
    return;
  }
  if (message === undefined) {
    if (samePath || savingMessage() === undefined) return;
    leaveAfterSave(() => pressAgain(link, url), url.href);
  }
  // Kept: the router never sees the click, so the URL and the edits stay.
  e.preventDefault();
  e.stopPropagation();
}

/** Follow a link that waited for a save. One that is no longer drawn is followed by its address. */
function pressAgain(link: HTMLAnchorElement, url: URL): void {
  if (!link.isConnected) {
    window.location.assign(url.href);
    return;
  }
  pressingAgain = true;
  try {
    link.click();
  } finally {
    pressingAgain = false;
  }
}

/** Whether the listeners are needed. */
const isGuarding = (): boolean => registrations.size > 0 || savesUnderWay.size > 0;

function install(): void {
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('click', onDocumentClick, true);
}

function uninstall(): void {
  window.removeEventListener('beforeunload', onBeforeUnload);
  document.removeEventListener('click', onDocumentClick, true);
  allowedByClick = null;
}

/**
 * Register unsaved edits until the returned release function is called. While
 * any registration is held, every departure the seam sees asks `message`
 * first. Prefer {@link useRegisterUnsavedEdits} in a component.
 */
export function registerUnsavedEdits(message: string, options?: UnsavedEditsOptions): () => void {
  const registration: Registration = { message, ...options };
  if (!isGuarding()) install();
  registrations.add(registration);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    registrations.delete(registration);
    if (!isGuarding()) uninstall();
  };
}

/**
 * Register the calling page's unsaved edits for as long as it is mounted and
 * `dirty`. Call it beside the state that holds the edits, with the question
 * the page asks before they are dropped, already translated. `heldByTab`: a
 * switch to another tab of the same item drops them as well.
 */
export function useRegisterUnsavedEdits(dirty: boolean, message: string, heldByTab = false): void {
  const inPane = useContext(HeldByPaneContext);
  useEffect(
    () => (dirty ? registerUnsavedEdits(message, { heldByTab, inPane }) : undefined),
    [dirty, message, heldByTab, inPane],
  );
}

/**
 * Register the calling page's save for as long as it is under way. A departure
 * meanwhile, one that {@link confirmUnsavedLeave} starts, a link to another
 * page, Back or Forward (objectstack#48452), waits for it: it goes on when the save has landed, and asks when it was refused and its edits are
 * registered as unsaved again. `message` is the same question, for a save that
 * does not answer.
 */
export function useRegisterSaveUnderWay(saving: boolean, message: string): void {
  const inPane = useContext(HeldByPaneContext);
  useEffect(() => {
    if (!saving) return undefined;
    const save = { message, inPane, index: entryIndex(), pathname: window.location.pathname };
    if (!isGuarding()) install();
    savesUnderWay.add(save);
    return () => {
      savesUnderWay.delete(save);
      if (!isGuarding()) uninstall();
      waitingToLeave?.resume();
    };
  }, [saving, message, inPane]);
}

/** The question of a save under way that a departure would not see the outcome of. */
const savingMessage = (scope?: LeaveScope): string | undefined =>
  [...savesUnderWay].find((save) => !scope?.paneOnly || save.inPane)?.message;

/**
 * Run `go` once the saves of the scope have answered and nothing is left to
 * lose; ask when something is, or when they do not answer. One departure waits
 * at a time, and none once the user is at another address.
 */
function leaveAfterSave(go: () => unknown, href?: string, scope?: LeaveScope): void {
  if (waitingToLeave) clearTimeout(waitingToLeave.timer);
  const from = window.location.href;
  const finish = () => {
    clearTimeout(waiting.timer);
    if (waitingToLeave !== waiting) return;
    waitingToLeave = null;
    if (window.location.href !== from) return;
    const unanswered = savingMessage(scope);
    if (unanswered === undefined) confirmUnsavedLeave(go, href, scope);
    else if (window.confirm(unanswered)) leaveAsAgreed(go);
  };
  const waiting = {
    // Once the commit that ended the save is over: it registers a refused value.
    resume: () => queueMicrotask(() => { if (savingMessage(scope) === undefined) finish(); }),
    timer: setTimeout(finish, SAVE_WAIT_MS),
  };
  waitingToLeave = waiting;
}

/**
 * Whether anything on screen holds unsaved edits now, for a caller that would
 * reload the page on its own: it offers the reload instead of starting it.
 */
export function hasUnsavedEdits(): boolean {
  return registrations.size > 0;
}

/**
 * Leave the page through `go` — a `navigate()`, a sign-out, an organization
 * switch — once nothing would be lost: at once when no page holds unsaved
 * edits, and otherwise only after the user confirms the registered question.
 * On Cancel `go` never runs, so the URL, the organization and the edits stay.
 *
 * `href` is the page `go` opens, as a link to it would carry it (the router's
 * basename included), where the caller knows it: edits kept on that page
 * ({@link UnsavedEditsOptions.keeps}) are then not asked about, as on a link.
 *
 * While a save is under way `go` waits for it ({@link useRegisterSaveUnderWay}),
 * so a value that the server refuses is asked about here, not lost after it.
 *
 * `scope`: what the departure drops, when that is less than the page.
 *
 * A `go` that returns a promise (one that ends in a document load, such as an
 * organization switch) keeps the `beforeunload` prompt quiet until it settles:
 * the user has answered once already.
 */
export function confirmUnsavedLeave(go: () => unknown, href?: string, scope?: LeaveScope): void {
  const message = latestMessage(
    href === undefined ? undefined : new URL(href, window.location.origin),
    false,
    scope,
  );
  if (message !== undefined) {
    if (window.confirm(message)) leaveAsAgreed(go);
  } else if (savingMessage(scope) !== undefined) {
    leaveAfterSave(go, href, scope);
  } else {
    go();
  }
}

/**
 * {@link confirmUnsavedLeave} for a switch to another tab of the same item: it
 * asks only about edits the open tab holds itself
 * ({@link UnsavedEditsOptions.heldByTab}). On Cancel the tab stays.
 */
export function confirmUnsavedTabSwitch(go: () => unknown): void {
  let message: string | undefined;
  for (const registration of registrations) if (registration.heldByTab) message = registration.message;
  if (message === undefined || window.confirm(message)) go();
}

/**
 * {@link confirmUnsavedLeave} for a button drawn above an open form dialog, as a
 * toast is. The form dialogs of `@object-ui/plugin-form` keep their edits to
 * themselves and register nothing: they hold the page with a `beforeunload`
 * listener of their own. So when nothing is registered, this puts the
 * browser's own question to the page, and a listener that would hold a reload
 * makes it ask `message` first. A registration is the whole answer where there
 * is one, so no departure asks twice, and none asks about edits it keeps at
 * `href` (read as {@link confirmUnsavedLeave} reads it).
 *
 * Only for such a button. A dialog covers every other way out, and some pages
 * hold `beforeunload` for work that an in-app move does not drop.
 */
export function confirmLeaveOverDialog(go: () => unknown, message: string, href?: string): void {
  if (registrations.size > 0) {
    confirmUnsavedLeave(go, href);
    return;
  }
  const held = !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  if (!held || window.confirm(message)) go();
}

/**
 * {@link confirmUnsavedLeave} for a departure whose address is known: it does
 * not ask when the click on a link to that address, on this page, has just been
 * answered with yes. Every other way to it (an action's button, a shortcut)
 * asks here, once. `scope` as in {@link confirmUnsavedLeave}.
 */
export function confirmUnsavedLeaveTo(address: string, go: () => unknown, scope?: LeaveScope): void {
  const allowed = allowedByClick;
  allowedByClick = null;
  if (allowed && allowed.from === window.location.href && allowed.to === appAddress(address)) leaveAsAgreed(go);
  else confirmUnsavedLeave(go, undefined, scope);
}

/** Run a departure the user agreed to, with the `beforeunload` prompt quiet meanwhile. */
function leaveAsAgreed(go: () => unknown): void {
  leaveConfirmed = true;
  let result: unknown;
  try {
    result = go();
  } catch (err) {
    leaveConfirmed = false;
    throw err;
  }
  if (result instanceof Promise) {
    const settle = () => {
      leaveConfirmed = false;
    };
    result.then(settle, settle);
  } else {
    leaveConfirmed = false;
  }
}

/** A form that asks before Back closes it ({@link useAskBeforeBack}). */
interface HeldForm {
  /** Puts the form's own question. */
  readonly ask: () => void;
  /** Whether the history entry the document is at is still one the form is open on. */
  readonly isOpenHere: () => boolean;
  /** The router's index of the entry the form was held on. */
  readonly index: number | undefined;
}

/** In the order they were held: the last one is the top window. */
const heldForms = new Set<HeldForm>();

/** The form a held Back is on its way back to. */
let returningTo: HeldForm | null = null;

/** The index `BrowserRouter` keeps in every history entry of its own. */
const entryIndex = (): number | undefined => (window.history.state as { idx?: number } | null)?.idx;

/**
 * Back (or Forward) that would close a held form: the router does not hear of
 * it, the document returns to the form's entry, and the form asks. The way back
 * is counted in the router's indexes. A window over another one shares the index
 * of the entry below it, so the count can fall short by some; then the next
 * `popstate` is still not the form's entry, and goes on from there.
 */
function onPopState(e: PopStateEvent): void {
  let left: HeldForm | undefined;
  for (const form of heldForms) if (!form.isOpenHere()) left = form;
  if (!left) {
    // Back on the form's entry, which the router never left. Hearing of it, the
    // router would hand out a new location, and a form takes the opening values
    // it carries for new ones.
    if (returningTo) e.stopImmediatePropagation();
    else holdBackOverSave(e);
    returningTo = null;
    return;
  }
  e.stopImmediatePropagation();
  const asked = returningTo === left;
  returningTo = left;
  const steps = left.index === undefined ? 0 : left.index - (entryIndex() ?? left.index);
  window.history.go(steps || 1);
  if (!asked) left.ask();
}

/** A Back (or Forward) over a save under way, while the document returns to the page that saves. */
let heldBack: {
  /** The router's index of the page's entry. */
  readonly index: number;
  /** From the page's entry to the one the user asked for. */
  readonly steps: number;
  readonly href: string;
  readonly scope: LeaveScope;
} | null = null;

/** The Back that waited is under way again: it has its answer. */
let goingBackAgain = false;

/**
 * Back (or Forward) off the page that saves, or out of the pane that does
 * (objectstack#48452): the router does not hear of it, the document returns to
 * the page's entry, and from there it is a departure like the ones from a
 * button. An entry that is not the router's own, or that only a window over the
 * page added (it shares the page's index), goes through.
 */
function holdBackOverSave(e: PopStateEvent): void {
  if (goingBackAgain) {
    goingBackAgain = false;
    return;
  }
  const at = entryIndex();
  if (!heldBack) {
    const { pathname, href } = window.location;
    const left = at === undefined ? undefined : [...savesUnderWay].find(
      (save) => save.index !== undefined && save.index !== at && (save.inPane || save.pathname !== pathname),
    );
    if (at === undefined || left?.index === undefined) return;
    heldBack = { index: left.index, steps: at - left.index, href, scope: { paneOnly: left.pathname === pathname } };
  }
  e.stopImmediatePropagation();
  const { index, steps, href, scope } = heldBack;
  if (at !== undefined && at !== index) {
    window.history.go(index - at);
    return;
  }
  heldBack = null;
  confirmUnsavedLeave(() => {
    goingBackAgain = true;
    window.history.go(steps);
  }, href, scope);
}

// As the module loads, and for good: a listener can keep the event from the ones
// added after it only, and the router adds its own when it mounts. In Chromium
// the capture phase does not change that order on the window.
if (typeof window !== 'undefined') window.addEventListener('popstate', onPopState);

/**
 * For a host whose form holds a history entry: Back asks the form's question
 * before it closes a form that has one to ask (objectstack#48066). Returns the
 * `onCloseGuardChange` of that `ModalForm`. Staying leaves the form, its input
 * and the address as they are, and the next Back asks again. `isOpenHere` reads
 * the document's current entry, which is already the one Back went to.
 */
export function useAskBeforeBack(isOpenHere: () => boolean): (ask: (() => void) | null) => void {
  const latest = useRef(isOpenHere);
  useEffect(() => { latest.current = isOpenHere; });
  const held = useRef<HeldForm | null>(null);
  return useCallback((ask) => {
    if (held.current) heldForms.delete(held.current);
    if (returningTo === held.current) returningTo = null;
    held.current = ask && { ask, isOpenHere: () => latest.current(), index: entryIndex() };
    if (held.current) heldForms.add(held.current);
  }, []);
}
