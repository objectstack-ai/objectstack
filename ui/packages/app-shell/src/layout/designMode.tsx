// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Design mode — the app shell's one place where an administrator changes the
 * app's frame in the running app (objectstack#36362, epic objectstack#36359):
 * entered from the app menu's 「Design mode」 (objectstack#36758: the mode
 * edits the app's layout; 「Edit app」 beside it opens the app in Studio),
 * shown as a bar across the top of the window with 「Design mode」,
 * 「Cancel」 and 「Save」 and nothing else (`DesignModeBar`).
 *
 * ## What the mode holds
 *
 * The mode is the shell's, not a page's: it is held by `ConsoleLayout` for the
 * app it was entered in, so it stays on while the administrator moves from
 * page to page of that app, and goes off when the app changes. It is never on
 * a phone, which draws no 「Design mode」.
 *
 * It holds the changes made under it, and nothing else but one thing: the
 * surface an arrival asked to open first ({@link DesignModeOpening},
 * objectstack#36907), held until that surface takes it. Each change is staged
 * under a key by the surface that makes it ({@link useDesignModeChange}): the
 * menu editor, and an object's one change (objectstack#39376, under
 * `designModeItemKey('object', NAME)`): the page header's pinned actions, a
 * record page's tabs, field groups and highlight fields (its tab row and its
 * field layout are their editors while the mode is on, objectstack#36737, as
 * Twenty customizes record page layouts under its one layout bar). A staged change
 * carries its own `commit`, the write that makes it real, so the mode needs
 * to know nothing about what a change is:
 *
 * - 「Save」 commits every staged change, then leaves the mode. A change that
 *   points at other staged items (`references`: their keys, such as the menu
 *   naming the dashboards its entries open) commits after them, so nothing is
 *   published pointing at an item that is not saved yet; otherwise changes
 *   commit in the order they were first staged ({@link designModeCommitOrder}).
 *   A commit that fails stops the save there: the changes committed before it
 *   are saved and leave the staging area, the failed one and every later one
 *   stay staged and are not sent, the mode stays on, and the failure is said.
 *   No server transaction spans the items: each commit is its own write.
 * - A commit may answer that it held its item instead of sending it
 *   ({@link DesignModeHeld}, objectstack#41934): the item is unfinished (a
 *   filter added and left empty, a card with no dataset), so nothing of it is
 *   written. It is no failure: the save goes on with the items that do not
 *   point at it, the held item stays staged with every other edit in it, the
 *   mode stays on, and the result list says what it still needs, muted, with
 *   no error toast.
 * - Each item's commit is pinned to the published version read when it was
 *   opened (objectstack#39372, `views/inPlacePublishPin.ts`). What somebody
 *   else published of an app's own item since is saved with the change
 *   (ADR-0171 D5), and where both changed the same place the commit asks
 *   which side counts ({@link DesignModeCommit}). Left undecided, and for an
 *   installed app's item, it is refused: nothing is written over theirs, and
 *   it fails with {@link designModeChangedElsewhere}.
 * - After a save that stopped, every item it held is listed with its outcome
 *   ({@link DesignModeItemResult}: saved, failed with the reason, or not
 *   sent), under the bar, until the next save, 「Cancel」 or a dismissal.
 * - 「Cancel」 drops every staged change and leaves the mode; the bar asks
 *   first while anything is staged (objectstack#43645). Nothing staged was
 *   written, so there is nothing to undo.
 * - With nothing staged, 「Save」 is off.
 * - A surface may also stage a change and save at once (`saveWith`): the
 *   change is committed with the rest, in the place its key holds, as if it
 *   had been staged and 「Save」 pressed. It is never staged on its own: when
 *   the save fails, what was staged under its key before stays staged and
 *   the change is gone, so a change that writes more than its key's value
 *   (the menu entry of a dashboard created for it, objectstack#36364) is
 *   never left staged for a later 「Save」 to half-write.
 *
 * ## What may be staged
 *
 * A change that could not be saved is refused when its item is selected, not
 * at 「Save」 ({@link useDesignModeRefusal}): the surface draws the item
 * read-only with the reason (a draft already pending in Studio, a read-only
 * package whose customization door is walled, a package the caller may not
 * write) and stages nothing for it. The write still judges again at 「Save」:
 * what changed between the selection and the save is refused there.
 *
 * ## What leaving costs
 *
 * While a change is staged, leaving the app drops it, so the shell's
 * unsaved-edits seam guards that departure (`chrome/unsavedEdits.ts`): a tab
 * close or reload asks through the browser's own prompt, a link out of the
 * app and the app switcher ask first. A link to another page of the same app
 * does not ask: the mode, and what it holds, go along. Every kind staged is
 * guarded alike: the guard reads only whether anything is staged.
 *
 * A reload drops what is staged, and the bar says so while something is:
 * a staged change carries its `commit`, a write bound to the surface that
 * staged it, which no browser storage can hold, and a change restored
 * without it would be one 「Save」 cannot write.
 *
 * ## What the mode designs in place
 *
 * While the mode is on, the item on screen is the item selected: a page of
 * the app that draws a designable item (a dashboard, objectstack#39371)
 * draws it editable in place, its canvas and its inspector beside the menu's
 * editor, and stages its change under the item's key
 * ({@link designModeItemKey}), so the bar is its only 「Save」 and
 * 「Cancel」, a change survives a move to another page and back, and the
 * bar's 「Cancel」 returns it read-only. Outside the mode such a page offers
 * an Edit that enters the mode with that item selected
 * ({@link DesignModeSelectOpening}).
 *
 * ## What the mode excludes
 *
 * A report's own editor is not the mode's yet: it saves on its own, with its
 * own 「Save」 in its page header (objectstack#36692). So the screen never
 * shows two Save/Cancel sets, and no editor outlives a mode that has ended,
 * the two exclude each other, both ways, through this one hold:
 *
 * - while the mode is on, that editor is not offered
 *   ({@link useDesignModeActive});
 * - while it is open it holds the mode out ({@link useHoldDesignModeOut}),
 *   and entering refuses, saying to save or cancel those changes first.
 *
 * A list's shared view is the mode's (objectstack#39377, superseding
 * objectstack#36737's live 「Update view」 for it): its structure, which is
 * the view's type, its columns and their order, its grouping, a board's
 * lanes and cards, and its default filter and sort, is staged under the
 * view's item key by the view settings and the list's 「Update view」, and
 * committed by 「Save」; outside the mode a shared view offers 「Reset」 and
 * 「Save as my view」 alone. What is the reader's own is never staged: column
 * widths, an ad-hoc filter or sort, what is collapsed, and the reader's own
 * views, which save on their own as before.
 *
 * Who may enter is the header button's gate (`useAppStudioEntry`, a workspace
 * administrator holding `manage_metadata`), read where the button is drawn
 * (`ShellPageActions`). The app's package need not be writable: a read-only
 * (installed) package's app enters too, and what the mode saves goes to that
 * package's customization package, as Studio's edits do, except where the
 * customization door is walled off for the caller. The mode has no address:
 * no URL enters it. A Studio dashboard list's 「New」 enters it by a one-time
 * arrival in the navigation state instead (`useDesignModeArrival`,
 * objectstack#36907), which asks {@link DesignModeValue.enterOpening}: the
 * same entry, refused the same way, with the 「Add menu item」 picker opened
 * on its dashboards once the menu's editor is drawn. A page's Edit enters it
 * the same way, naming its item ({@link DesignModeSelectOpening}), and so does
 * a Studio list's click on a dashboard (objectstack#39375,
 * `designModeSelectArrival`), which also names the list it came from: the
 * bar's × goes back to it ({@link DesignModeValue.studioReturn}). Each
 * change's `commit` is a write the server judges again.
 *
 * @module
 */

import * as React from 'react';
import { toast } from 'sonner';
import { useObjectTranslation } from '@object-ui/i18n';
import { registerUnsavedEdits } from '../chrome/unsavedEdits.js';
import { loadLiveMergeDialog, type AskClash, type ClashAnswer } from '../views/metadata-admin/liveMerge.js';

/** What a surface says about a change besides its value and its write. */
export interface DesignModeChangeOptions {
  /** What the save's result list calls the item, in the viewer's language; absent, {@link designModeItemName}. */
  readonly label?: string;
  /**
   * The keys of the other items this change points at ({@link designModeItemKey}):
   * whichever of them are staged commit first, and when one of them is not
   * saved this change is not sent. A key nothing stages is ignored.
   */
  readonly references?: readonly string[];
  /**
   * objectstack#45521 — one sentence the bar says while this change is staged,
   * in place of its general one: what is not saved, and whom it is for.
   */
  readonly note?: string;
  /** What is said once a save has landed this change with everything else staged. */
  readonly savedNote?: string;
}

/**
 * objectstack#41934 — what a commit answers when it held its item unsent
 * because the item is unfinished: `held` is the line the save's result list
 * shows for it, in the viewer's language (what it still needs, and that the
 * change is kept). Nothing of the item was written; it stays staged.
 */
export interface DesignModeHeld {
  readonly held: string;
}

/** Whether a commit's answer is {@link DesignModeHeld}. */
export function isDesignModeHeld(answer: unknown): answer is DesignModeHeld {
  return typeof answer === 'object' && answer !== null && typeof (answer as DesignModeHeld).held === 'string';
}

/**
 * The write that makes a staged change real: resolves when it landed,
 * answers {@link DesignModeHeld} when it sent nothing because the item is
 * unfinished, and throws the reason it did not land. `ask` has the
 * administrator choose where somebody else changed the same place.
 */
export type DesignModeCommit<T> = (value: T, ask: AskClash) => Promise<void | DesignModeHeld>;

/** One staged change: its value, the write that makes it real, and what it points at. */
export interface DesignModeChange<T> extends DesignModeChangeOptions {
  readonly value: T;
  readonly commit: DesignModeCommit<T>;
}

type StagedChanges = ReadonlyMap<string, DesignModeChange<unknown>>;

const NO_CHANGES: StagedChanges = new Map();

/**
 * The key a whole item of the app is staged under, `type/name` (a dashboard,
 * a report, a page, a view): the one spelling both the surface that edits the
 * item and a change that points at it (the menu's `references`) use.
 */
export function designModeItemKey(type: string, name: string): string {
  return `${type}/${name}`;
}

/**
 * The order 「Save」 commits `changes` in: every change after the staged
 * changes it references, otherwise in the order first staged. Where the
 * references go round in a circle, the circle's changes keep their staged
 * order.
 */
export function designModeCommitOrder(changes: ReadonlyMap<string, { readonly references?: readonly string[] }>): string[] {
  const pending = [...changes.keys()];
  const placed = new Set<string>();
  const order: string[] = [];
  const waitsOn = (key: string) =>
    (changes.get(key)?.references ?? []).some((ref) => ref !== key && changes.has(ref) && !placed.has(ref));
  while (pending.length > 0) {
    const at = pending.findIndex((key) => !waitsOn(key));
    const [next] = pending.splice(at >= 0 ? at : 0, 1);
    placed.add(next);
    order.push(next);
  }
  return order;
}

/**
 * What the save's result list calls the item staged under `key` when its
 * change names no `label`: a generic name. Every surface that stages an
 * object's or another item's change names it (`label`); a key itself is
 * never shown.
 */
export function designModeItemName(_key: string, t: ReturnType<typeof useObjectTranslation>['t']): string {
  return t('designMode.results.other', { defaultValue: 'Another change' });
}

/**
 * objectstack#39372 — why an item was not saved when its commit was refused
 * because somebody else published it since it was opened (its publish is
 * pinned to the published row read then): the reason every staged kind gives
 * the save's result list, in the viewer's language. The item stays staged.
 */
export function designModeChangedElsewhere(t: ReturnType<typeof useObjectTranslation>['t']): string {
  return t('designMode.results.changedElsewhere', {
    defaultValue: 'Changed by someone else since you opened it, so your changes were not saved over theirs. They are still staged.',
  });
}

/** How one staged item fared in a save. */
export type DesignModeItemOutcome = 'saved' | 'failed' | 'held' | 'not-sent';

/** One line of a save's result list. */
export interface DesignModeItemResult {
  readonly key: string;
  /** The change's `label`, else the name {@link designModeItemName} reads from its key. */
  readonly label: string;
  readonly outcome: DesignModeItemOutcome;
  /**
   * Why it failed (`failed`), the line its commit held it with (`held`), or
   * the item it waited on (`not-sent`, when it referenced the failed or held one).
   */
  readonly reason?: string;
}

/** An item of the app as the mode names it: its metadata type (`dashboard`, `report`) and its name. */
export interface DesignModeItemRef {
  readonly type: string;
  readonly name: string;
}

/**
 * The 「Add menu item」 picker, on its dashboards, at the end of the menu's
 * top level (objectstack#36907). `studioReturn` is the Studio list the
 * arrival came from, which the dashboard created there goes back to
 * (`?studio=`), or `null`. The menu's editor takes it.
 */
export interface DesignModeAddMenuItemOpening {
  readonly column: 'dashboard';
  readonly studioReturn: string | null;
}

/**
 * An item selected on entry (objectstack#39371): the page that draws the
 * item named takes it ({@link useDesignModeSelected}) and draws the item
 * editable. Any designable kind names itself the same way: its metadata type
 * and its name.
 */
export interface DesignModeSelectOpening {
  readonly select: DesignModeItemRef;
  /**
   * The Studio list the entry came from (objectstack#39375: a Studio list
   * click opens the item's app with it selected), which the bar's × goes
   * back to ({@link DesignModeValue.studioReturn}); absent or `null`, none.
   */
  readonly studioReturn?: string | null;
}

/** What an entry asks the mode to open first, held until the surface it names takes it. */
export type DesignModeOpening = DesignModeAddMenuItemOpening | DesignModeSelectOpening;

/** Whether `opening` asks for the 「Add menu item」 picker. */
export function isAddMenuItemOpening(opening: DesignModeOpening | null): opening is DesignModeAddMenuItemOpening {
  return opening !== null && 'column' in opening && opening.column === 'dashboard';
}

/** The Studio list an entry's `opening` came from, or `null`. */
function openingStudioReturn(opening: DesignModeOpening): string | null {
  const studioReturn = opening.studioReturn;
  return typeof studioReturn === 'string' && studioReturn ? studioReturn : null;
}

/** Whether `opening` selects an item, and, given `item`, that item. */
export function isSelectOpening(opening: DesignModeOpening | null, item?: DesignModeItemRef): opening is DesignModeSelectOpening {
  if (opening === null || !('select' in opening)) return false;
  const { select } = opening;
  if (!select || typeof select.type !== 'string' || !select.type || typeof select.name !== 'string' || !select.name) return false;
  return !item || (select.type === item.type && select.name === item.name);
}

/** The mode as the shell holds it, for the app it is on. */
export interface DesignModeValue {
  /** On, for the app on screen. */
  readonly active: boolean;
  /** The mode can be on here: never on a phone, where nothing enters it. */
  readonly available: boolean;
  /** At least one change is staged. */
  readonly dirty: boolean;
  /** What the staged changes say of themselves on the bar ({@link DesignModeChangeOptions.note}), in staged order. */
  readonly notes: readonly string[];
  /**
   * The Studio list the mode was entered from, while it is on: the entry's
   * opening named it (objectstack#39375), and the bar draws a × back to it.
   * `null` when the entry came from the app itself.
   */
  readonly studioReturn: string | null;
  /** A save is under way: the bar's buttons wait, and so should every editor. */
  readonly saving: boolean;
  /**
   * Turn the mode on for the app on screen; `false`, and the reason said,
   * while a report's own editor holds the mode out.
   */
  readonly enter: () => boolean;
  /**
   * {@link DesignModeValue.enter}, then hold `opening` for the surface that
   * opens it ({@link useDesignModeOpening}); `false`, nothing held and the
   * reason said, where `enter` refuses.
   */
  readonly enterOpening: (opening: DesignModeOpening) => boolean;
  /** Drop every staged change and leave the mode. */
  readonly cancel: () => void;
  /** Commit every staged change, then leave the mode; `false` when one failed or was held. */
  readonly save: () => Promise<boolean>;
  /**
   * The last save's outcome for every item it held, while that save stopped
   * and the mode is still on; `null` otherwise.
   */
  readonly results: readonly DesignModeItemResult[] | null;
  /** Put the result list away. */
  readonly dismissResults: () => void;
  /** What the save under way asks ({@link DesignModeCommit}), for the bar to draw; `null` while it asks nothing. */
  readonly question: React.ReactElement | null;
}

interface DesignModeStore extends DesignModeValue {
  readonly changes: StagedChanges;
  /** What an arrival asked to open first, until that surface takes it. */
  readonly opening: DesignModeOpening | null;
  /** Take {@link DesignModeStore.opening} when `accepts` it: it is answered once. */
  readonly takeOpening: (accepts: (opening: DesignModeOpening) => boolean) => DesignModeOpening | null;
  readonly stage: (key: string, change: DesignModeChange<unknown>) => void;
  readonly unstage: (key: string) => void;
  /** Save every staged change with `change` in `key`'s place; `false` when one failed or was held. */
  readonly saveWith: (key: string, change: DesignModeChange<unknown>) => Promise<boolean>;
  /** Hold the mode out while an editor of its own is open; the answer lets go. */
  readonly holdOut: () => () => void;
}

const DesignModeContext = React.createContext<DesignModeStore | null>(null);

interface HeldMode {
  /** The app the mode was entered in; `null` while the mode is off. */
  readonly app: string | null;
  readonly changes: StagedChanges;
  /** What an arrival asked to open first, not yet taken. */
  readonly opening: DesignModeOpening | null;
  /** The last save's result list, while it stopped. */
  readonly results: readonly DesignModeItemResult[] | null;
  /** The Studio list the mode was entered from, kept while it is on. */
  readonly studioReturn: string | null;
  /** `savedNote`s of what a save that stopped had landed: said once the rest is saved too. */
  readonly landed: readonly string[];
}

const OFF: HeldMode = { app: null, changes: NO_CHANGES, opening: null, results: null, studioReturn: null, landed: [] };

/**
 * Whether `url` is a page of the app at `appBasePath` (`/apps/SEGMENT`), read
 * against the address on screen so a router basename in front of it counts.
 */
export function isPageOfApp(url: URL, appBasePath: string, currentPathname: string): boolean {
  const at = currentPathname.indexOf(appBasePath);
  const prefix = at >= 0 ? currentPathname.slice(0, at + appBasePath.length) : appBasePath;
  return url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
}

/**
 * The mode for `appName`, held by the shell: hand its answer to
 * {@link DesignModeProvider}. `enabled` is `false` where the mode is never on
 * (a phone); the staged changes are kept, unseen, until it is `true` again.
 */
export function useDesignModeController({
  appName,
  appBasePath,
  enabled,
}: {
  appName: string;
  appBasePath: string;
  enabled: boolean;
}): DesignModeStore {
  const { t, language } = useObjectTranslation();
  const [held, setHeld] = React.useState<HeldMode>(OFF);
  const [saving, setSaving] = React.useState(false);
  const [question, setQuestion] = React.useState<React.ReactElement | null>(null);
  /** How many editors of their own hold the mode out. */
  // Counted in a ref, not state: an editor that opens in the same commit as
  // an arrival asks to enter (objectstack#36907) holds the mode out before
  // that entry is judged.
  const heldOut = React.useRef(0);

  // Another app: the mode and what it held were the previous app's.
  if (held.app !== null && held.app !== appName) setHeld(OFF);

  const on = held.app !== null && held.app === appName;
  const active = on && enabled;
  const changes = on ? held.changes : NO_CHANGES;
  const opening = active ? held.opening : null;
  const results = on ? held.results : null;
  const studioReturn = active ? held.studioReturn : null;
  const dirty = changes.size > 0;
  const notes = React.useMemo(() => {
    const said = [...changes.values()].flatMap((change) => (change.note ? [change.note] : []));
    // A change that says nothing of itself is still lost on a reload.
    return said.length > 0 && said.length < changes.size
      ? [...said, t('designMode.notKept', { defaultValue: 'Unsaved changes are not kept if the page reloads.' })]
      : said;
  }, [changes, t]);

  const heldRef = React.useRef(held);
  React.useLayoutEffect(() => {
    heldRef.current = held;
  });

  const enterWith = React.useCallback(
    (asked: DesignModeOpening | null): boolean => {
      if (heldOut.current > 0) {
        toast.error(
          t('designMode.editorOpen', {
            defaultValue: 'Save or cancel your dashboard or report changes before entering Design mode.',
          }),
        );
        return false;
      }
      setHeld((prev) => {
        const entered = prev.app === appName ? prev : { ...OFF, app: appName };
        if (!asked) return entered;
        return { ...entered, opening: asked, studioReturn: openingStudioReturn(asked) ?? entered.studioReturn };
      });
      return true;
    },
    [appName, t],
  );
  // `enter` takes no argument: a button's click event is never an opening.
  const enter = React.useCallback((): boolean => enterWith(null), [enterWith]);
  const enterOpening = React.useCallback(
    (asked: DesignModeOpening): boolean =>
      enterWith(isAddMenuItemOpening(asked) || isSelectOpening(asked) ? asked : null),
    [enterWith],
  );
  const takeOpening = React.useCallback((accepts: (opening: DesignModeOpening) => boolean): DesignModeOpening | null => {
    const taken = heldRef.current.opening;
    if (!taken || !accepts(taken)) return null;
    setHeld((prev) => (prev.opening === taken ? { ...prev, opening: null } : prev));
    return taken;
  }, []);

  const holdOut = React.useCallback(() => {
    heldOut.current += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      heldOut.current -= 1;
    };
  }, []);

  const cancel = React.useCallback(() => {
    setHeld(OFF);
  }, []);

  const stage = React.useCallback((key: string, change: DesignModeChange<unknown>) => {
    setHeld((prev) => {
      if (prev.app === null) return prev;
      const next = new Map(prev.changes);
      next.set(key, change);
      return { ...prev, changes: next };
    });
  }, []);

  const unstage = React.useCallback((key: string) => {
    setHeld((prev) => {
      if (prev.app === null || !prev.changes.has(key)) return prev;
      const next = new Map(prev.changes);
      next.delete(key);
      return { ...prev, changes: next };
    });
  }, []);

  const ask = React.useCallback<AskClash>(async (clash) => {
    // Its dialog did not load: nothing is decided for the administrator.
    const loaded = await loadLiveMergeDialog(language).catch(() => null);
    if (!loaded) return 'cancel';
    return new Promise<ClashAnswer>((resolve) => {
      const answer = (choice: ClashAnswer) => {
        setQuestion(null);
        resolve(choice);
      };
      setQuestion(<loaded.LiveClashDialog question={clash} onAnswer={answer} locale={loaded.locale} />);
    });
  }, [language]);

  const savingRef = React.useRef(false);
  const commitAll = React.useCallback(async (extra?: { key: string; change: DesignModeChange<unknown> }): Promise<boolean> => {
    if (savingRef.current) return false;
    const start = heldRef.current;
    if (start.app === null) return false;
    const changes = extra ? new Map(start.changes).set(extra.key, extra.change) : start.changes;
    const labelOf = (key: string) => changes.get(key)?.label ?? designModeItemName(key, t);
    savingRef.current = true;
    setSaving(true);
    setHeld((prev) => (prev.results ? { ...prev, results: null } : prev));
    const results: DesignModeItemResult[] = [];
    let failed: string | null = null;
    // Held items (objectstack#41934): the save goes on past them, but not with an item that points at one.
    const heldKeys = new Set<string>();
    // Whose author took theirs where both had changed one place (ADR-0171 D5): its `savedNote` names what was not kept.
    const tookTheirs = new Set<string>();
    try {
      for (const key of designModeCommitOrder(changes)) {
        const change = changes.get(key)!;
        if (failed !== null) {
          // Not sent: it stays staged for the next 「Save」.
          const waited = change.references?.includes(failed);
          results.push({ key, label: labelOf(key), outcome: 'not-sent', ...(waited ? { reason: labelOf(failed) } : {}) });
          continue;
        }
        const waitsOnHeld = change.references?.find((ref) => ref !== key && heldKeys.has(ref));
        if (waitsOnHeld !== undefined) {
          results.push({ key, label: labelOf(key), outcome: 'not-sent', reason: labelOf(waitsOnHeld) });
          continue;
        }
        let answer: void | DesignModeHeld;
        try {
          answer = await change.commit(change.value, async (clash) => {
            const side = await ask(clash);
            if (side === 'theirs') tookTheirs.add(key);
            return side;
          });
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          failed = key;
          results.push({ key, label: labelOf(key), outcome: 'failed', reason });
          toast.error(t('designMode.saveFailed', { defaultValue: 'Some changes were not saved: {{reason}}', reason }));
          continue;
        }
        if (isDesignModeHeld(answer)) {
          // Nothing of it was written: it stays staged, and no error is raised for unfinished work.
          heldKeys.add(key);
          results.push({ key, label: labelOf(key), outcome: 'held', reason: answer.held });
          continue;
        }
        results.push({ key, label: labelOf(key), outcome: 'saved' });
        // Saved: off the list, unless it was staged again while it was sent.
        // A change saved with `saveWith` supersedes what its key held.
        const was = start.changes.get(key);
        setHeld((prev) => {
          const now = prev.changes.get(key);
          if (now === undefined || (now !== change && now !== was)) return prev;
          const next = new Map(prev.changes);
          next.delete(key);
          return { ...prev, changes: next };
        });
      }
      const landed = [
        ...start.landed,
        ...results.flatMap(({ key, outcome }) => (outcome === 'saved' && !tookTheirs.has(key) ? changes.get(key)?.savedNote ?? [] : [])),
      ];
      if (failed !== null || heldKeys.size > 0) {
        setHeld((prev) => (prev.app === start.app ? { ...prev, results, landed } : prev));
        return false;
      }
      setHeld((prev) => (prev.changes.size === 0 ? OFF : { ...prev, landed: [] }));
      if (landed.length > 0) toast.success(landed.join(' '));
      return true;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [t, ask]);
  const dismissResults = React.useCallback(() => {
    setHeld((prev) => (prev.results ? { ...prev, results: null } : prev));
  }, []);
  const save = React.useCallback(() => commitAll(), [commitAll]);
  const saveWith = React.useCallback(
    (key: string, change: DesignModeChange<unknown>) => commitAll({ key, change }),
    [commitAll],
  );

  // Leaving the app drops what is staged; a page of the same app keeps it.
  const leaveMessage = t('designMode.leaveUnsaved', {
    defaultValue: 'Leave Design mode? Your unsaved changes will be lost.',
  });
  React.useEffect(() => {
    if (!dirty) return undefined;
    return registerUnsavedEdits(leaveMessage, {
      keeps: (url) => isPageOfApp(url, appBasePath, window.location.pathname),
    });
  }, [dirty, leaveMessage, appBasePath]);

  return React.useMemo(
    () => ({
      active,
      available: enabled,
      dirty,
      notes,
      studioReturn,
      saving,
      enter,
      enterOpening,
      cancel,
      save,
      results,
      dismissResults,
      question,
      changes,
      opening,
      takeOpening,
      stage,
      unstage,
      saveWith,
      holdOut,
    }),
    [active, enabled, dirty, notes, studioReturn, saving, enter, enterOpening, cancel, save, results, dismissResults, question, changes, opening, takeOpening, stage, unstage, saveWith, holdOut],
  );
}

/** Hands the shell's mode to the pages and the chrome under it. */
export function DesignModeProvider({ value, children }: { value: DesignModeStore; children: React.ReactNode }) {
  return <DesignModeContext.Provider value={value}>{children}</DesignModeContext.Provider>;
}

/** The mode, or `null` outside a shell that holds one (Home, Studio, a bare test mount). */
export function useDesignMode(): DesignModeValue | null {
  return React.useContext(DesignModeContext);
}

/** Whether the mode is on for the app on screen; `false` outside a shell that holds one. */
export function useDesignModeActive(): boolean {
  return React.useContext(DesignModeContext)?.active ?? false;
}

/**
 * What an entry asked the mode to open first, for the surface that opens it:
 * `opening` while one `accepts` names is held and the mode is on, `take` to
 * answer it once. An opening `accepts` does not name is left for its own
 * surface. Outside a shell that holds the mode, nothing.
 */
export function useDesignModeOpening<K extends DesignModeOpening>(
  accepts: (opening: DesignModeOpening | null) => opening is K,
): {
  readonly opening: K | null;
  readonly take: () => K | null;
} {
  const store = React.useContext(DesignModeContext);
  const takeOpening = store?.takeOpening;
  const acceptsRef = React.useRef(accepts);
  React.useLayoutEffect(() => {
    acceptsRef.current = accepts;
  });
  const take = React.useCallback(
    () => (takeOpening?.((opening) => acceptsRef.current(opening)) as K | null | undefined) ?? null,
    [takeOpening],
  );
  const opening = store?.opening ?? null;
  return { opening: accepts(opening) ? opening : null, take };
}

/**
 * Whether the item `type`/`name` a page draws is selected under the mode
 * (objectstack#39371): while the mode is on, the item on screen is the one
 * selected, so its page draws it editable in place. An entry that asked for
 * this item ({@link DesignModeSelectOpening}) is taken here, once; one that
 * names another item is left for that item's page. `name` `null`: no item
 * yet, nothing selected. Outside a shell that holds the mode, `false`.
 */
export function useDesignModeSelected(type: string, name: string | null): boolean {
  const active = useDesignModeActive();
  const item = React.useMemo(() => (name ? { type, name } : null), [type, name]);
  const named = React.useCallback(
    (opening: DesignModeOpening | null): opening is DesignModeSelectOpening => item !== null && isSelectOpening(opening, item),
    [item],
  );
  const { opening, take } = useDesignModeOpening(named);
  React.useEffect(() => {
    if (opening) take();
  }, [opening, take]);
  return active && item !== null;
}

/**
 * The other half of the exclusion: a report's own editor holds the mode out
 * while `open`, so entering it refuses and says why (objectstack#36692).
 * Outside a shell that holds the mode, nothing.
 */
export function useHoldDesignModeOut(open: boolean): void {
  const holdOut = React.useContext(DesignModeContext)?.holdOut;
  React.useEffect(() => (open && holdOut ? holdOut() : undefined), [open, holdOut]);
}

/**
 * The extension point: a surface that changes something under the mode stages
 * its change under `key` (one key per thing changed, such as the app's menu),
 * and the mode saves or drops it with the rest. `value` is what is staged
 * under `key`, `undefined` when nothing is: a surface draws from it, so its
 * pending state survives a page change. `options` names the item for the
 * save's result list and the other items it points at
 * ({@link DesignModeChangeOptions}). `saveWith` saves every staged change
 * with `value` in `key`'s place, and leaves the mode when all were saved
 * (`false` when one failed or was held; outside a shell that holds the mode, `false` and
 * nothing written). Outside a shell that holds the mode, nothing is ever
 * staged and `stage` does nothing.
 */
export function useDesignModeChange<T>(key: string): {
  readonly value: T | undefined;
  readonly stage: (value: T, commit: DesignModeCommit<T>, options?: DesignModeChangeOptions) => void;
  readonly unstage: () => void;
  readonly saveWith: (value: T, commit: DesignModeCommit<T>, options?: DesignModeChangeOptions) => Promise<boolean>;
} {
  const store = React.useContext(DesignModeContext);
  const staged = store?.changes.get(key) as DesignModeChange<T> | undefined;
  const storeStage = store?.stage;
  const storeUnstage = store?.unstage;
  const stage = React.useCallback(
    (value: T, commit: DesignModeCommit<T>, options?: DesignModeChangeOptions) =>
      storeStage?.(key, { ...options, value, commit: commit as DesignModeCommit<unknown> }),
    [storeStage, key],
  );
  const unstage = React.useCallback(() => storeUnstage?.(key), [storeUnstage, key]);
  const storeSaveWith = store?.saveWith;
  const saveWith = React.useCallback(
    async (value: T, commit: DesignModeCommit<T>, options?: DesignModeChangeOptions) =>
      storeSaveWith
        ? storeSaveWith(key, { ...options, value, commit: commit as DesignModeCommit<unknown> })
        : false,
    [storeSaveWith, key],
  );
  return { value: staged?.value, stage, unstage, saveWith };
}

/** Whether the item a surface has selected may be changed under the mode. */
export interface DesignModeRefusal {
  /** The check is still reading: draw the item read-only until it answers. */
  readonly checking: boolean;
  /** Why the item cannot be changed here, or `null` when it can. */
  readonly reason: string | null;
}

const NOT_CHECKED: DesignModeRefusal = { checking: false, reason: null };
const CHECKING: DesignModeRefusal = { checking: true, reason: null };

/**
 * The selection-time half of what may be staged: while the mode is on and
 * `item` names the selected item (`null`: none), `check` reads whether a
 * change to it could be saved and answers the reason it could not, or
 * `null`. The surface draws the item read-only with `reason` and stages
 * nothing for it; while `checking`, it offers no change either. It is asked
 * again when the item changes and each time the mode is entered. A check that
 * fails to read refuses nothing: the write's own check at 「Save」 judges.
 * Outside the mode, or outside a shell that holds it, nothing is checked.
 */
export function useDesignModeRefusal(item: string | null, check: () => Promise<string | null>): DesignModeRefusal {
  const active = useDesignModeActive();
  const checkRef = React.useRef(check);
  React.useLayoutEffect(() => {
    checkRef.current = check;
  });
  const [answer, setAnswer] = React.useState<{ item: string; refusal: DesignModeRefusal } | null>(null);
  // Leaving the mode forgets the answer: the next entry asks again.
  if (!active && answer !== null) setAnswer(null);
  React.useEffect(() => {
    if (!active || item === null) return undefined;
    let current = true;
    checkRef.current().then(
      (reason) => current && setAnswer({ item, refusal: { checking: false, reason } }),
      () => current && setAnswer({ item, refusal: NOT_CHECKED }),
    );
    return () => {
      current = false;
    };
  }, [active, item]);
  if (!active || item === null) return NOT_CHECKED;
  return answer?.item === item ? answer.refusal : CHECKING;
}
