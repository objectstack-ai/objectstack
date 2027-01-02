/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record drawer's in-place stack (objectstack#26679, maintainer rulings
 * 2-5 on that card).
 *
 * A record drawer is ONE drawer. A related row, a lookup value or any other
 * record link inside it opens that record in the same drawer, one level down,
 * and the previous record stays on a stack: the bar's left side shows `←` and
 * the path (each ancestor returns to its level), `←` / `Esc` go back one
 * level, `Esc` at the root closes and `✕` closes the whole stack. `↑` `↓`
 * step through the current level's sibling set — the rows its list showed
 * beside it — and never cross a level. The bar's one `⤢` opens the level
 * shown as the full page (objectstack#35854), with the ancestors as its
 * `?from=` trail; the root's page keeps its list as its origin. The drawer
 * has no wider state of its own: it is a floating card at its own width.
 *
 * **What survives a reload.** Only the root is addressable: on an object list
 * it is `?recordId=`, which a reload reopens. The levels above it live in
 * component memory, so a reload shows the root record.
 *
 * **`?tab=`.** Every level reads the one record-tab URL parameter, so a level
 * that is left keeps the tab it showed and gets it back when the stack returns
 * to it; a newly opened level starts on its page's default tab.
 *
 * Two hosts mount it: the object list (`objectViewRecordOverlay.tsx`, the root
 * is the list row the URL names) and the record page itself
 * ({@link RecordPageDrawerHost}, mounted by `RecordDetailView` when it is not
 * embedded: a related row or lookup on the page opens over it). Whether a
 * record opens here at all is its object's own way of opening — the drawer by
 * default, the page where the object declares `navigation.mode: 'page'`
 * (`opensInRecordDrawer`, `./recordDrawerContext.ts`).
 */

import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';
import { useHref, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import {
  NavigationOverlay,
  type NavigationOverlayMode,
  type RecordTopBarStepper,
  RecordHeaderBarContext,
  type RecordHeaderBar,
  ObjectIconTile,
  RecordTopBarButton,
  Skeleton,
} from '@object-ui/components';
import type { FieldContainerLike } from '@object-ui/core';
import { confirmUnsavedLeave, hasUnsavedEdits } from '../chrome/unsavedEdits.js';
import { documentHref } from './documentHref.js';
import { AssistantIcon } from '../layout/assistantIcon.js';
import { useChatDockControl } from '../layout/chatDockControl.js';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { servedObjectLabel, servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import { prefetchRelatedCounts, relatedCountTargetsIn } from '@object-ui/plugin-detail/core';
import { useFilterScope } from '@object-ui/react';
import {
  RECORD_DETAIL_TAB_PARAM,
  RECORD_RELATED_ENLARGE_PARAM,
  RECORD_RELATED_ENLARGE_PUSHED_STATE,
  RECORD_TRAIL_PARAM,
  appendRecordTrail,
  encodeRecordTrail,
  type RecordTrailEntry,
} from '../urlParams.js';
import { appRecordPath, routableObjectNames } from './RelatedRecordActionsBridge.js';
import {
  RecordDrawerContext,
  RecordPaneBarContext,
  RecordPaneContext,
  type RecordDrawerApi,
  type RecordPaneApi,
  type RecordPaneBarApi,
  recordPaneWidth,
  recordPreviewWidthKey,
} from './recordDrawerContext.js';

export {
  opensInRecordDrawer,
  useRecordDrawer,
  useRecordPane,
  useRecordPaneBar,
  type RecordDrawerApi,
  type RecordPaneApi,
  type RecordPaneBarApi,
} from './recordDrawerContext.js';

/** One level of the stack: a record, and what the drawer learned about it. */
export interface RecordDrawerLevel {
  objectName: string;
  recordId: string;
  /** The ids of the level's sibling set, in the order its list showed them. */
  siblings?: readonly string[];
  /**
   * The sibling set's own name — the group or board lane the record sits in
   * on a grouped list (objectstack#28461) — which the counter's tooltip says
   * in place of the list's.
   */
  scope?: string;
  /**
   * How many records the level's list matched (objectstack#35853): the M of
   * 「第 N 条，共 M 条」 when the list has loaded fewer rows than it matched.
   * Absent: the sibling set's own length.
   */
  total?: number;
  /**
   * objectstack#39270 — the level's list declined its total (it loads as it
   * scrolls and hides its count): the sibling set is the rows loaded so far,
   * not the set, so the counter prints no 「N / M」 — ↓ ↑ alone.
   */
  totalUnknown?: boolean;
  /** The record's title, learned when a level above it was opened from it. */
  title?: string;
  /** The `?tab=` the level showed when a level above it was opened. */
  tab?: string | null;
}

/** The history-state key a handed-back stack rides under (consumed once). */
const RESTORE_STATE_KEY = 'recordDrawerRestore';

function isLevel(value: unknown): value is RecordDrawerLevel {
  const v = value as RecordDrawerLevel | null | undefined;
  return !!v && typeof v.objectName === 'string' && v.objectName !== ''
    && typeof v.recordId === 'string' && v.recordId !== '';
}

/** The stack a page's ↗ return hands back to a host, or `undefined`. */
export function readRestoredPath(state: unknown): RecordDrawerLevel[] | undefined {
  const path = (state as Record<string, unknown> | null | undefined)?.[RESTORE_STATE_KEY];
  return Array.isArray(path) && path.length > 0 && path.every(isLevel) ? path : undefined;
}

/** History state without the restore key — the restore is consumed once. */
function withoutRestore(state: unknown): unknown {
  if (!state || typeof state !== 'object' || !(RESTORE_STATE_KEY in state)) return state;
  const { [RESTORE_STATE_KEY]: _consumed, ...rest } = state as Record<string, unknown>;
  return Object.keys(rest).length > 0 ? rest : null;
}

const levelKey = (level: { objectName: string; recordId: string } | null | undefined) =>
  level ? `${level.objectName}:${level.recordId}` : null;

/** A record the drawer can show next. */
export interface RecordDrawerUpcoming {
  objectName: string;
  recordId: string;
}

/**
 * The records a `↑` / `↓` press would show (objectstack#27056, Target 4;
 * objectstack#27545, Target 5): the current level's siblings on both sides,
 * the one in the direction of the last step (`↓` before any) first. Empty
 * with no stepper, and outside a drawer. The record drawn in the pane reads
 * it to warm those records' related counts while the reader looks at this one.
 */
export const RecordDrawerUpcomingContext = createContext<readonly RecordDrawerUpcoming[]>([]);

/**
 * The drawers that name a record but are not drawn yet (objectstack#32685),
 * one token per {@link RecordStackDrawer}. The console's record form
 * (`?form=`) is a task over the record drawer: opened from the drawer, it is
 * the later layer, painted above the sheet and first to answer `Esc`. Both
 * are body portals at one z-index, so the layer opened LAST is the top one.
 * A URL that names both — a reload, a shared link — mounts the form at once
 * while the drawer opens a moment later, and the drawer lands on top. The
 * host of the form holds it shut while this set is not empty, so the form
 * opens after the drawer it was opened over, as it does from a click.
 */
export type RecordDrawersOpening = ReadonlySet<symbol>;

const RecordDrawerOpeningContext = createContext<Dispatch<SetStateAction<RecordDrawersOpening>> | null>(null);

/** Publishes the setter of a {@link RecordDrawersOpening} set to the drawers below. */
export const RecordDrawerOpeningProvider = RecordDrawerOpeningContext.Provider;

/** No drawer is opening. */
export const NO_RECORD_DRAWERS_OPENING: RecordDrawersOpening = new Set<symbol>();

/**
 * Whether the record form the URL opens may open now. It waits one commit
 * after it is asked for — that commit's drawers report from their layout
 * effects, which run before this host's — then opens while no drawer is
 * opening. Once open it stays open: a drawer that starts opening under an open
 * form never closes it. Hand `requested` true only while the form can be
 * drawn, and the result to the form's `open`.
 */
export function useRecordFormOpensOverDrawers(requested: boolean, opening: RecordDrawersOpening): boolean {
  const [armed, setArmed] = useState(false);
  const [shown, setShown] = useState(false);
  const open = requested && armed && (shown || opening.size === 0);
  useLayoutEffect(() => {
    setArmed(requested);
  }, [requested]);
  useLayoutEffect(() => {
    setShown(open);
  }, [open]);
  return open;
}

/**
 * The record drawers open over a record PAGE (objectstack#33112), one token
 * per {@link RecordPageDrawerHost} with a record open. Its levels live in
 * component state, not in the URL, so the console cannot read them there as
 * it reads the list's `?recordId=`. A level derives its related lists from
 * the objects that point at ITS object, which the record route's scope (the
 * objects pointing at the page's object) does not hold for a grandchild; the
 * host of the route joins the whole registry to the scope while this set is
 * not empty, as it does for `?recordId=`.
 */
export type RecordPageDrawersOpen = ReadonlySet<symbol>;

const RecordPageDrawerOpenContext = createContext<Dispatch<SetStateAction<RecordPageDrawersOpen>> | null>(null);

/** Publishes the setter of a {@link RecordPageDrawersOpen} set to the record pages below. */
export const RecordPageDrawerOpenProvider = RecordPageDrawerOpenContext.Provider;

/** No record page holds a drawer open. */
export const NO_RECORD_PAGE_DRAWERS_OPEN: RecordPageDrawersOpen = new Set<symbol>();

/** Holds a token in the context's set while `active`, from the commit that sets it. */
function useReportToken(
  setTokens: Dispatch<SetStateAction<ReadonlySet<symbol>>> | null,
  active: boolean,
) {
  const [token] = useState(() => Symbol('record-drawer'));
  useLayoutEffect(() => {
    if (!setTokens || !active) return undefined;
    setTokens((prev) => new Set(prev).add(token));
    return () => {
      setTokens((prev) => {
        if (!prev.has(token)) return prev;
        const next = new Set(prev);
        next.delete(token);
        return next;
      });
    };
  }, [setTokens, token, active]);
}

/**
 * Reports a drawer that names a record and is not drawn yet, from the commit
 * that mounts it, until the commit that draws it.
 */
function useReportDrawerOpening(opening: boolean) {
  useReportToken(useContext(RecordDrawerOpeningContext), opening);
}

/**
 * Warms the related counts of the records a pane step would show
 * (objectstack#27056, Target 4; objectstack#27545, Target 5: the next and the
 * previous): the related lists of `page` — the page drawn now, which a sibling
 * of the same object draws too — counted for each, so its tab badges and cards
 * draw from the store. Renders nothing. Waits for `ready` (the record drawn now
 * has loaded), so the warm-up never competes with the reads of the record on
 * screen.
 */
export function PrefetchUpcomingRelatedCounts({
  page,
  objectName,
  dataSource,
  fieldsOf,
  ready,
}: {
  page: unknown;
  objectName: string | undefined;
  dataSource: unknown;
  fieldsOf?: (objectName: string) => FieldContainerLike;
  ready: boolean;
}) {
  const upcoming = useContext(RecordDrawerUpcomingContext);
  const scope = useFilterScope();
  const targets = relatedCountTargetsIn(page);
  const parentIds = ready ? upcoming.filter((u) => u.objectName === objectName).map((u) => u.recordId) : [];
  const key = parentIds.length > 0 && targets.length > 0 ? JSON.stringify([parentIds, targets]) : '';
  const latest = useRef({ targets, dataSource, fieldsOf, scope, parentIds });
  latest.current = { targets, dataSource, fieldsOf, scope, parentIds };
  useEffect(() => {
    if (!key) return;
    const { targets: warm, dataSource: ds, fieldsOf: fields, scope: session, parentIds: ids } = latest.current;
    for (const parentId of ids) {
      void prefetchRelatedCounts(warm, { parentId, dataSource: ds, fieldsOf: fields }, session);
    }
    // `key` is the content of the targets and the records (AGENTS.md #10).
  }, [key]);
  return null;
}

/**
 * The `?tab=` reader and writer the stack saves and restores levels through.
 * Written with `replace` (switching levels stacks no history entries) and
 * with the entry's own history state, which the record page's back link
 * reads.
 */
function useRecordTabParam() {
  const [, setSearchParams] = useSearchParams();
  const location = useLocation();
  // The router's location, read at call time: a handler outlives the render
  // it was made in.
  const locationRef = useRef(location);
  locationRef.current = location;
  const read = useCallback(
    () => new URLSearchParams(locationRef.current.search).get(RECORD_DETAIL_TAB_PARAM),
    [],
  );
  const write = useCallback(
    (tab: string | null | undefined) => {
      const sp = new URLSearchParams(locationRef.current.search);
      if ((sp.get(RECORD_DETAIL_TAB_PARAM) ?? null) === (tab ?? null)) return;
      if (tab) sp.set(RECORD_DETAIL_TAB_PARAM, tab);
      else sp.delete(RECORD_DETAIL_TAB_PARAM);
      setSearchParams(sp, { replace: true, state: locationRef.current.state });
    },
    [setSearchParams],
  );
  return { read, write };
}

/**
 * {@link leaveRecordPage} for the record a pane shows (objectstack#48028): the
 * pane closes, or shows another record, over a page that stays. So the address
 * the question judges is the one already shown: edits the host keeps on it
 * (a staged design) are not asked about.
 *
 * `pageHolds`: the record page under the pane holds unsaved edits of its own.
 * A way out that keeps that page (✕, a step, a level) drops none of them, and
 * nothing tells them from the pane's, so no question is asked then; the press
 * still ends first. A way out that leaves the page too (`leavesPage`: the full
 * page, the assistant's entry) drops both, so it asks whatever the page holds.
 */
export function useLeaveShownRecord(
  pageHolds?: RefObject<boolean>,
): (go: () => void, options?: { leavesPage?: boolean }) => void {
  const { pathname, search } = useLocation();
  const href = documentHref(useHref('/'), `${pathname}${search}`);
  const hrefRef = useRef(href);
  hrefRef.current = href;
  return useCallback(
    (go, options) => {
      if (pageHolds?.current && !options?.leavesPage) setTimeout(go, 0);
      else leaveRecordPage(go, hrefRef.current);
    },
    [pageHolds],
  );
}

/**
 * The stack over a host-controlled root (level 0). The levels reset whenever
 * the root changes — another row, a step at the root, a close — except to the
 * path a ⤢ return restores for that same root.
 */
export function useRecordDrawerStack({
  root,
  restoredPath,
  onRootStep,
  pageHolds,
}: {
  root: RecordDrawerLevel | null;
  restoredPath?: RecordDrawerLevel[];
  onRootStep?: (recordId: string) => void;
  /** The page under the pane holds unsaved edits of its own (see {@link useLeaveShownRecord}). */
  pageHolds?: RefObject<boolean>;
}) {
  const rootKey = levelKey(root);
  const restores = (candidate: RecordDrawerLevel[] | undefined) =>
    !!candidate && levelKey(candidate[0]) === rootKey;
  const [state, setState] = useState<{
    rootKey: string | null;
    restore: RecordDrawerLevel[] | undefined;
    path: RecordDrawerLevel[];
  }>(() => ({ rootKey, restore: restoredPath, path: restores(restoredPath) ? restoredPath! : [] }));
  let stored = state.path;
  if (state.rootKey !== rootKey || state.restore !== restoredPath) {
    // A new root starts a new stack; a restore handed over for THIS root
    // replaces it. Compared by the restore's own value — the host keeps it in
    // state until it closes — never by a memoised identity.
    if (restores(restoredPath) && (state.restore !== restoredPath || state.rootKey !== rootKey)) {
      stored = restoredPath!;
    } else if (state.rootKey !== rootKey) {
      stored = [];
    }
    setState({ rootKey, restore: restoredPath, path: stored });
  }
  // Level 0 is the host's root, annotated with what the stack learned on it.
  const path: RecordDrawerLevel[] = useMemo(
    () => (root ? [{ ...root, title: stored[0]?.title, tab: stored[0]?.tab }, ...stored.slice(1)] : []),
    [root, stored],
  );
  const depth = path.length - 1;
  const current = root ? path[depth] : null;
  const tabParam = useRecordTabParam();
  const leave = useLeaveShownRecord(pageHolds);

  const push = useCallback<RecordDrawerApi['open']>(
    (objectName, recordId, options) => {
      if (!root) return;
      leave(() => {
        const leftTab = tabParam.read();
        setState((prev) => {
          const base = prev.path.length > 0 ? prev.path : [root];
          const top = base[base.length - 1];
          if (top.objectName === objectName && top.recordId === String(recordId)) return prev;
          const annotated = [...base];
          annotated[annotated.length - 1] = {
            ...top,
            tab: leftTab,
            ...(options?.fromTitle ? { title: options.fromTitle } : {}),
          };
          annotated.push({
            objectName,
            recordId: String(recordId),
            ...(options?.siblings ? { siblings: options.siblings.map(String) } : {}),
          });
          return { ...prev, path: annotated };
        });
        // The new level opens on its own page's default tab.
        tabParam.write(null);
      });
    },
    [root, tabParam, leave],
  );

  /** Return to level `target` (0 = the root), restoring the tab it showed. */
  const popTo = useCallback(
    (target: number) => {
      if (target < 0 || target >= depth) return;
      leave(() => {
        tabParam.write(path[target].tab ?? null);
        setState((prev) => ({ ...prev, path: prev.path.slice(0, target + 1) }));
      });
    },
    [depth, path, tabParam, leave],
  );

  // The direction of the last ↑ / ↓ step: the record after the current one
  // in that direction is the one prefetched (`upcoming` below).
  const [stepDirection, setStepDirection] = useState<1 | -1>(1);

  /** The current level's previous / next sibling, when it has a set, and its place in it. */
  const stepper = useMemo<RecordTopBarStepper | undefined>(() => {
    if (!current?.siblings || current.siblings.length === 0) return undefined;
    if (depth === 0 && !onRootStep) return undefined;
    const index = current.siblings.indexOf(current.recordId);
    if (index < 0) return undefined;
    const go = (recordId: string, direction: 1 | -1) => () => leave(() => {
      setStepDirection(direction);
      if (depth === 0) {
        onRootStep?.(recordId);
        return;
      }
      setState((prev) => {
        const next = [...prev.path];
        const top = next[next.length - 1];
        next[next.length - 1] = { objectName: top.objectName, recordId, siblings: top.siblings, scope: top.scope };
        return { ...prev, path: next };
      });
    });
    return {
      onPrevious: index > 0 ? go(current.siblings[index - 1], -1) : undefined,
      onNext: index < current.siblings.length - 1 ? go(current.siblings[index + 1], 1) : undefined,
      ...(current.totalUnknown
        ? {}
        : { position: { index, total: Math.max(current.total ?? 0, current.siblings.length) } }),
    };
  }, [current, depth, onRootStep, leave]);

  // The records a step shows: onward in the last step's direction first, then
  // back the other way.
  const upcomingIds =
    stepper && current?.siblings
      ? (() => {
          const index = current.siblings.indexOf(current.recordId);
          return [current.siblings[index + stepDirection], current.siblings[index - stepDirection]]
            .filter((id): id is string => typeof id === 'string');
        })()
      : [];
  const upcomingKey = upcomingIds.join('\n');
  const upcomingObject = current?.objectName ?? null;
  const upcoming = useMemo<readonly RecordDrawerUpcoming[]>(
    () => (upcomingKey && upcomingObject
      ? upcomingKey.split('\n').map((recordId) => ({ objectName: upcomingObject, recordId }))
      : []),
    [upcomingKey, upcomingObject],
  );

  return { path, depth, current, push, popTo, stepper, upcoming, tabParam, leave };
}

export type RecordDrawerStack = ReturnType<typeof useRecordDrawerStack>;

/**
 * The pane itself: the shared `NavigationOverlay` — the drawer over
 * `mainContent` (the list) — with the record's top
 * bar (objectstack#27524, Target 7): at the root the breadcrumb 「对象 › 记录名」
 * (the object returns to the list: it closes the pane), one level down `←`
 * and the path (objectstack#26679); on the right the counter and ↓ ↑, the
 * record's ⊟ when its tier has a right column (portalled into the bar by the
 * record, `RecordPaneBarContext`), ⤢ / ⤡ and ✕. It draws the current level
 * through the host's `renderRecord`, inside the contexts that make every
 * record link below it open one level down and the record header's
 * 「Open as full page」 open the level shown.
 */
export function RecordStackDrawer({
  stack,
  open,
  mode = 'drawer',
  width,
  storageKey,
  objects,
  mainContent,
  listObjectName,
  stepScope,
  onClose,
  onOpenAsPage,
  renderRecord,
}: {
  stack: RecordDrawerStack;
  open: boolean;
  mode?: NavigationOverlayMode;
  width?: string | number;
  storageKey?: string;
  objects: ReadonlyArray<unknown>;
  /** The list the pane opens from (`NavigationOverlay.mainContent`). */
  mainContent?: ReactNode;
  /**
   * The object of the list's rows (objectstack#36015): the root marks its row
   * in the list only when it is a record of that object, not a record a lookup
   * chip opened. Absent ⇒ the root is always the list's row.
   */
  listObjectName?: string;
  /**
   * The root level's set by name — the list view it came from — for the
   * counter's tooltip, unless the level names its own set (its group).
   */
  stepScope?: string;
  onClose: () => void;
  /** The record header's 「Open as full page」 — the path from the root to the record shown, inclusive. */
  onOpenAsPage?: (path: RecordDrawerLevel[]) => void;
  renderRecord: (level: RecordDrawerLevel) => ReactNode;
}) {
  const { objectLabel, objectPluralLabel } = useObjectLabel();
  const { t, language } = useObjectTranslation();
  const { path, depth, current, push, popTo, stepper, upcoming, leave } = stack;
  const close = useCallback(() => leave(onClose), [leave, onClose]);
  useReportDrawerOpening(!!current && !open);
  const api = useMemo<RecordDrawerApi>(() => ({ open: push }), [push]);
  const pane = useMemo<RecordPaneApi | null>(
    () => (onOpenAsPage ? { openAsPage: () => leave(() => onOpenAsPage(path), { leavesPage: true }) } : null),
    [onOpenAsPage, path, leave],
  );
  // objectstack#36998 — the drawer card sits over the right end of the
  // console's top bar, where the assistant's one standing entry (「Ask AI」)
  // is, and over the assistant's drawer. So the bar carries the entry itself,
  // drawn where that entry is (a layout hosting the assistant hands a dock
  // handle only while the runtime serves AI): it opens the record shown as
  // its full page, as ⤢ does, then opens the assistant beside it.
  const dock = useChatDockControl();
  const assistantEntry = dock && pane ? (
    <RecordTopBarButton
      label={t('home.askAI', { defaultValue: 'Ask AI' })}
      onClick={() => {
        // On Cancel the record stays, and so does the closed dock.
        leave(() => {
          onOpenAsPage?.(path);
          // ui ADR-0057 Amendment A5 — the entry's opening, as the top bar's.
          if (dock.openEntry) dock.openEntry();
          else dock.open();
        }, { leavesPage: true });
      }}
      data-testid="record-pane-open-assistant"
    >
      <AssistantIcon className="h-3.5 w-3.5" />
    </RecordTopBarButton>
  ) : null;
  // The bar's slot for the record's ⊟, and the titles the records drawn
  // reported, by level key: the breadcrumb names the record, and an ancestor
  // that was not opened with a title is still named by the one it reported.
  const [toggleSlot, setToggleSlot] = useState<HTMLElement | null>(null);
  const [titles, setTitles] = useState<Readonly<Record<string, string>>>({});
  // objectstack#35593 / objectstack#35853 — the record header draws the
  // record's name and tags, and its button group, into the bar's record row
  // (these two slots). While it holds them the bar draws no name of its own.
  const [headerTitleSlot, setHeaderTitleSlot] = useState<HTMLElement | null>(null);
  const [headerActionSlot, setHeaderActionSlot] = useState<HTMLElement | null>(null);
  const [headerClaimed, setHeaderClaimed] = useState(false);
  // objectstack#36149 / objectstack#36201 — the pane is the side preview: the
  // record's name first, one labelled action, Edit and the id's copy in `⋯`.
  const headerBar = useMemo<RecordHeaderBar>(
    () => ({ titleSlot: headerTitleSlot, actionSlot: headerActionSlot, claim: setHeaderClaimed, preview: true }),
    [headerTitleSlot, headerActionSlot],
  );
  const currentObject = current?.objectName;
  const bar = useMemo<RecordPaneBarApi>(
    () => ({
      toggleSlot,
      reportTitle: (recordId: string, title: string | undefined) => {
        if (!currentObject || !title) return;
        const key = `${currentObject}:${recordId}`;
        setTitles((prev) => (prev[key] === title ? prev : { ...prev, [key]: title }));
      },
    }),
    [toggleSlot, currentObject],
  );
  const defOf = (objectName: string) =>
    objects.find((o) => (o as { name?: unknown } | null)?.name === objectName);
  const labelOf = (objectName: string) => {
    const def = defOf(objectName);
    return def ? servedObjectLabel({ name: objectName, label: (def as { label?: unknown }).label }, language, objectLabel, objectName) : objectName;
  };
  const pluralLabelOf = (objectName: string) => {
    const def = defOf(objectName);
    return def
      ? servedObjectPluralLabel({ ...(def as { label?: unknown; pluralLabel?: unknown }), name: objectName }, language, objectPluralLabel, objectName)
      : objectName;
  };
  const shortId = (recordId: string) => `#${recordId.length > 12 ? `${recordId.slice(0, 8)}…` : recordId}`;
  const knownTitleOf = (level: RecordDrawerLevel) => titles[levelKey(level)!] || level.title;
  // An ancestor was the shown record before, so its page reported its name (or
  // its short id, for a record with none); the short id is left only for an
  // ancestor never drawn, which a deep link opens under the shown one.
  const titleOf = (level: RecordDrawerLevel) => knownTitleOf(level) || shortId(level.recordId);
  const crumbClass =
    'min-w-0 truncate rounded px-1 hover:bg-accent hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  // The record row's icon: the object's tile, as the full page draws it
  // (objectstack#35985 — white glyph on the object's colour, gray without one).
  const rootDef = current ? (defOf(current.objectName) as { icon?: unknown; color?: unknown } | undefined) : undefined;
  const rootIcon = typeof rootDef?.icon === 'string'
    ? <ObjectIconTile icon={rootDef.icon} color={typeof rootDef.color === 'string' ? rootDef.color : undefined} />
    : null;
  // objectstack#35853 — the bar's record row: the icon, then the record's
  // name and tags as the record header draws them into the slot; until it
  // does (a record with no header, a read in flight), the bar's own name.
  // objectstack#36235 — the page reports that name once it holds the record
  // (the short id only for a record with nothing to be named by); while the
  // read is in flight the row draws a placeholder, never the raw id.
  const currentTitle = current ? knownTitleOf(current) : undefined;
  const recordRow = current ? (
    <>
      {rootIcon}
      {!headerClaimed && (currentTitle ? (
        <span className="min-w-0 truncate text-base font-medium text-foreground" data-record-drawer-title="">
          {currentTitle}
        </span>
      ) : (
        <Skeleton className="h-5 w-32 shrink-0" data-record-drawer-title-pending="" aria-hidden="true" />
      ))}
      <span ref={setHeaderTitleSlot} className="flex min-w-0 items-center empty:hidden" data-record-bar-title="" />
    </>
  ) : undefined;
  const rootScope = current?.scope ?? stepScope;
  const scopedStepper = stepper && depth === 0 && rootScope
    // The view's name returns to the list, which is under the drawer: closing is the way back.
    ? { ...stepper, scope: rootScope, onScope: close }
    : stepper;
  // objectstack#35853 — the navigation row's left end: one level down the
  // ancestors, each returning to its level, then the shown record's object;
  // at the root with a list context nothing (↑ ↓ and 「第 N 条，共 M 条 · 视图名」
  // say where it is), and with none the object's name.
  const trail = !current ? undefined : depth > 0 ? (
    <nav className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground" data-testid="record-drawer-trail">
      {path.slice(0, depth).map((level, index) => (
        <span key={`${index}:${levelKey(level)}`} className="flex min-w-0 items-center gap-1">
          <button type="button" onClick={() => popTo(index)} className={crumbClass}>
            {labelOf(level.objectName)}{' '}
            <span className="font-medium text-foreground">{titleOf(level)}</span>
          </button>
          <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
        </span>
      ))}
      <span className="truncate" aria-current="page">{labelOf(current.objectName)}</span>
    </nav>
  ) : scopedStepper ? undefined : (
    <nav
      aria-label={t('common.breadcrumb', { defaultValue: 'Breadcrumb' })}
      className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
      data-testid="record-drawer-crumb"
    >
      <span className="min-w-0 truncate px-1" data-record-crumb-object="">{pluralLabelOf(current.objectName)}</span>
    </nav>
  );
  return (
    <NavigationOverlay
      isOpen={open && !!current}
      isOverlay
      mode={mode}
      width={width}
      selectedRecord={current ? { id: current.recordId } : null}
      close={close}
      setIsOpen={(next: boolean) => {
        if (!next) close();
      }}
      mainContent={mainContent}
      activeListRecordId={path[0] && (listObjectName === undefined || path[0].objectName === listObjectName) ? path[0].recordId : null}
      storageKey={storageKey}
      onBack={depth > 0 ? () => popTo(depth - 1) : undefined}
      trail={trail}
      stepper={scopedStepper}
      actionSlotRef={setHeaderActionSlot}
      recordRow={recordRow}
      onExpand={pane ? () => pane.openAsPage() : undefined}
      toggles={
        <>
          <span ref={setToggleSlot} className="contents" data-record-pane-toggles="" />
          {assistantEntry}
        </>
      }
    >
      {() => (
        <RecordDrawerContext.Provider value={api}>
          <RecordPaneContext.Provider value={pane}>
            <RecordPaneBarContext.Provider value={bar}>
              <RecordHeaderBarContext.Provider value={headerBar}>
              <RecordDrawerUpcomingContext.Provider value={upcoming}>
                {/* Keyed by level and object: a step to a sibling swaps the record
                    in place (the view follows `recordIdOverride`), while a level
                    change is a different record page. */}
                <Fragment key={`${depth}:${current?.objectName}`}>
                  {current ? renderRecord(current) : null}
                </Fragment>
              </RecordDrawerUpcomingContext.Provider>
              </RecordHeaderBarContext.Provider>
            </RecordPaneBarContext.Provider>
          </RecordPaneContext.Provider>
        </RecordDrawerContext.Provider>
      )}
    </NavigationOverlay>
  );
}

/**
 * Portal the record's panel switches into the top bar of the pane it is drawn
 * in (objectstack#27524, Target 7): the bar owns the place, the record owns
 * whether a switch applies. Draws nothing until the bar's slot has mounted,
 * and nothing outside a pane.
 */
export function RecordPaneBarToggles({ children }: { children: ReactNode }) {
  const bar = useContext(RecordPaneBarContext);
  if (!bar?.toggleSlot || children == null || children === false) return null;
  return createPortal(children, bar.toggleSlot);
}

/**
 * The page the record header's 「Open as full page」 opens from a pane level:
 * the record's route, with the levels below it as the `?from=` trail its back
 * link walks, after `leading` (the trail the host itself sits under, if any).
 * `null` when the console cannot route there.
 */
export function expandedRecordPath(
  appName: string | undefined,
  objects: ReadonlyArray<unknown>,
  path: RecordDrawerLevel[],
  leadingTrail?: string | null,
): string | null {
  const target = path[path.length - 1];
  if (!target) return null;
  const url = appRecordPath(appName, routableObjectNames(objects), target.objectName, target.recordId);
  if (url === null) return null;
  let trail = leadingTrail ?? null;
  for (const level of path.slice(0, -1)) {
    const entry: RecordTrailEntry = { o: level.objectName, i: level.recordId, ...(level.title ? { t: level.title } : {}) };
    trail = appendRecordTrail(trail, entry);
  }
  if (!trail || encodeRecordTrail([]) === trail) return url;
  const sp = new URLSearchParams();
  sp.set(RECORD_TRAIL_PARAM, trail);
  return `${url}?${sp.toString()}`;
}

/**
 * Take a ↗ return's restored stack out of the history state, once: it is
 * handed to the host as state of its own, and the history entry is rewritten
 * without it, so a later reload or Back shows the root alone. The host clears
 * it when its drawer closes, so a later open of the same root starts fresh.
 */
export function useTakenRestore(): [RecordDrawerLevel[] | undefined, () => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const [taken, setTaken] = useState<RecordDrawerLevel[] | undefined>();
  const restored = readRestoredPath(location.state);
  useEffect(() => {
    if (!restored) return;
    setTaken(restored);
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { replace: true, state: withoutRestore(location.state) },
    );
  }, [restored, location, navigate]);
  const clear = useCallback(() => setTaken(undefined), []);
  return [taken, clear];
}

/** `state` without `keys` — `null` when nothing else is left. */
function withoutKeys(state: unknown, keys: readonly string[]): Record<string, unknown> {
  const rest = { ...((state && typeof state === 'object' ? state : {}) as Record<string, unknown>) };
  for (const key of keys) delete rest[key];
  return rest;
}

/** `pathname` with the record segment `/record/<from>` naming `to` instead, or `null`. */
function siblingRecordPath(pathname: string, from: string, to: string): string | null {
  for (const id of [encodeURIComponent(from), from]) {
    const marker = `/record/${id}`;
    const at = pathname.lastIndexOf(marker);
    const after = pathname.slice(at + marker.length);
    if (at >= 0 && (after === '' || after.startsWith('/'))) {
      return `${pathname.slice(0, at)}/record/${encodeURIComponent(to)}${after}`;
    }
  }
  return null;
}

/**
 * Where a page opened from a list's rows (its `from` siblings) goes to show
 * the sibling `toId` in place of `fromId`: the same route with the record
 * segment renamed, the same `?tab=`, an open related tab left behind, and the
 * history state carried along. `null` when the pathname names no `fromId`
 * record. The counter's ↓ ↑ navigate here with `replace`; so does the
 * approvals queue's 「open the next one」 after a decision
 * (`approval-decision/approvalQueueAdvance.tsx`), with its own `from`.
 */
export function siblingRecordStep(
  location: { pathname: string; search: string; state: unknown },
  fromId: string,
  toId: string,
): { to: { pathname: string; search: string }; state: Record<string, unknown> } | null {
  const pathname = siblingRecordPath(location.pathname, fromId, toId);
  if (pathname === null) return null;
  const pageSearch = new URLSearchParams(location.search);
  pageSearch.delete(RECORD_RELATED_ENLARGE_PARAM);
  const qs = pageSearch.toString();
  return {
    to: { pathname, search: qs ? `?${qs}` : '' },
    state: withoutKeys(location.state, [RECORD_RELATED_ENLARGE_PUSHED_STATE]),
  };
}

/** What a page opened from a list knows about that list. */
export interface RecordPageReturn {
  /**
   * The counter and ↓ ↑ over the list's rows (objectstack#27524, Target 7;
   * objectstack#35853): a step replaces the page with the sibling's, the way
   * back following it.
   */
  stepper?: RecordTopBarStepper;
  /**
   * The list the page came from, as it was left — its view, filters, sort,
   * search and grouping ride in its URL — for the bar's ✕ (objectstack#35854).
   * Absent on a page opened any other way.
   */
  toList?: () => void;
}

/**
 * The rows a list showed, handed in the page's `from` state by the list that
 * opened it (objectstack#27524): its name click and its record links.
 */
export function readFromSiblings(state: unknown): readonly string[] | undefined {
  const from = (state as { from?: { siblings?: unknown } } | null | undefined)?.from;
  const siblings = from?.siblings;
  return Array.isArray(siblings) && siblings.every((id) => typeof id === 'string')
    ? (siblings as string[])
    : undefined;
}

/** The name of those rows' own set — their group on a grouped list (objectstack#28461). */
function readFromScope(state: unknown): string | undefined {
  const scope = (state as { from?: { scope?: unknown } } | null | undefined)?.from?.scope;
  return typeof scope === 'string' && scope !== '' ? scope : undefined;
}

/** How many records that list matched — the M of 「第 N 条，共 M 条」 (objectstack#35853). */
function readFromTotal(state: unknown): number | undefined {
  const total = (state as { from?: { total?: unknown } } | null | undefined)?.from?.total;
  return typeof total === 'number' && Number.isSafeInteger(total) && total > 0 ? total : undefined;
}

/** Whether that list declined its total, so no M is known (objectstack#39270). */
function readFromTotalUnknown(state: unknown): boolean {
  return (state as { from?: { totalUnknown?: unknown } } | null | undefined)?.from?.totalUnknown === true;
}

/** The list's own URL, which the page's ✕ returns to (objectstack#35854). */
function readFromPathname(state: unknown): string | undefined {
  const pathname = (state as { from?: { pathname?: unknown } } | null | undefined)?.from?.pathname;
  return typeof pathname === 'string' && pathname.startsWith('/') ? pathname : undefined;
}

/**
 * Leave the record page from one of its own buttons: with no question while
 * nothing is unsaved, else once the page's question is answered
 * (objectstack#47735).
 *
 * The question waits for the press to end. A field edited in place saves on a
 * press outside it, and on a touch screen that save starts only after the
 * button's own click: asked at once, the user would be warned about a value
 * that this same press saves.
 */
export function leaveRecordPage(go: () => void, href: string): void {
  if (!hasUnsavedEdits()) go();
  else setTimeout(() => confirmUnsavedLeave(go, href), 0);
}

/**
 * The record page's list provenance (objectstack#35854) and its step set
 * (objectstack#27524, Target 7; objectstack#35853). A page a list opened — the
 * record's name, the drawer's ⤢, a record link — carries that list in its
 * history `from` state: the list's URL, its name, the rows it showed and the
 * count it matched. History state survives a reload of the tab, so the page
 * keeps it. The page gets the counter and ↓ ↑ over those rows, and a ✕ that
 * returns to the list's URL, where the list's own scroll memory puts the
 * reader back. A page opened any other way — a direct link, a notification, a
 * search, a new tab — carries none: no counter, no ↓ ↑.
 *
 * Each of them leaves the record from a button, so each asks the page's own
 * question first while it holds an unsaved edit (objectstack#47735).
 */
export function useRecordPageReturn(recordId: string | undefined): RecordPageReturn {
  const location = useLocation();
  const navigate = useNavigate();
  const rootHref = useHref('/');
  return useMemo<RecordPageReturn>(() => {
    const listPath = readFromPathname(location.state);
    const toList = listPath
      ? () => leaveRecordPage(() => navigate(listPath), documentHref(rootHref, listPath))
      : undefined;
    const siblings = readFromSiblings(location.state);
    const scope = readFromScope(location.state);
    const total = readFromTotal(location.state);
    const totalUnknown = readFromTotalUnknown(location.state);
    const index = recordId && siblings ? siblings.indexOf(recordId) : -1;
    if (!recordId || !siblings || index < 0) return toList ? { toList } : {};
    // The `from` state goes along unchanged: the next page has the same list.
    const go = (nextId: string) => () => {
      const step = siblingRecordStep(
        { pathname: location.pathname, search: location.search, state: location.state },
        recordId,
        nextId,
      );
      if (step === null) return;
      leaveRecordPage(
        () => navigate(step.to, { replace: true, state: step.state }),
        documentHref(rootHref, `${step.to.pathname}${step.to.search}`),
      );
    };
    return {
      ...(toList ? { toList } : {}),
      stepper: {
        onPrevious: index > 0 ? go(siblings[index - 1]) : undefined,
        onNext: index < siblings.length - 1 ? go(siblings[index + 1]) : undefined,
        // objectstack#39270 — a list that declined its total: its rows are
        // the windows it loaded, so no 「N / M」, ↓ ↑ alone.
        ...(totalUnknown ? {} : { position: { index, total: Math.max(total ?? 0, siblings.length) } }),
        ...(scope ? { scope } : {}),
      },
    };
  }, [location.state, location.pathname, location.search, recordId, navigate, rootHref]);
}

/**
 * The record page as a drawer host (objectstack#26679 target 4): a related
 * row or a lookup value on the page opens its record in a drawer over the
 * page, under the same rules as the list's drawer; an object that declares
 * `page` still navigates (the bridge asks {@link opensInRecordDrawer}).
 *
 * The page's own `?tab=` is set aside while the drawer is open and restored
 * when it closes.
 */
export function RecordPageDrawerHost({
  appName,
  objects,
  pageObjectName,
  pageRecordId,
  pageTitle,
  renderRecord,
  children,
}: {
  appName: string | undefined;
  objects: ReadonlyArray<unknown>;
  pageObjectName: string | undefined;
  pageRecordId: string | undefined;
  pageTitle: string | undefined;
  renderRecord: (level: RecordDrawerLevel) => ReactNode;
  children: ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [restored, clearRestored] = useTakenRestore();
  const [root, setRoot] = useState<RecordDrawerLevel | null>(null);
  // A handed-back stack reopens the drawer at the root it left.
  useEffect(() => {
    if (!restored) return;
    const [first] = restored;
    setRoot({ objectName: first.objectName, recordId: first.recordId, ...(first.siblings ? { siblings: first.siblings } : {}) });
  }, [restored]);
  const pageTab = useRef<string | null>(null);
  const onRootStep = useCallback(
    (recordId: string) => setRoot((prev) => (prev ? { ...prev, recordId } : prev)),
    [],
  );
  // objectstack#48028 — whether the page held unsaved edits when the pane opened.
  const pageHolds = useRef(false);
  const stack = useRecordDrawerStack({ root, restoredPath: restored, onRootStep, pageHolds });
  const { push, tabParam } = stack;
  useReportToken(useContext(RecordPageDrawerOpenContext), !!root);

  const openFromPage = useCallback<RecordDrawerApi['open']>(
    (objectName, recordId, options) => {
      if (root) {
        push(objectName, recordId, options);
        return;
      }
      // Once this press has ended: it may save the page's own open field.
      setTimeout(() => {
        pageHolds.current = hasUnsavedEdits();
      }, 0);
      pageTab.current = tabParam.read();
      tabParam.write(null);
      setRoot({
        objectName,
        recordId: String(recordId),
        ...(options?.siblings ? { siblings: options.siblings.map(String) } : {}),
      });
    },
    [root, push, tabParam],
  );
  const api = useMemo<RecordDrawerApi>(() => ({ open: openFromPage }), [openFromPage]);

  const close = useCallback(() => {
    setRoot(null);
    clearRestored();
    tabParam.write(pageTab.current);
    pageTab.current = null;
  }, [tabParam, clearRestored]);

  /** The record header's 「Open as full page」 inside the drawer over the page. */
  const openAsPage = useCallback(
    (path: RecordDrawerLevel[]) => {
      // The page itself heads the trail: it is the record the drawer opened
      // over, after the trail the page already sits under.
      const pageTrail =
        pageObjectName && pageRecordId
          ? appendRecordTrail(new URLSearchParams(location.search).get(RECORD_TRAIL_PARAM), {
              o: pageObjectName,
              i: pageRecordId,
              ...(pageTitle ? { t: pageTitle } : {}),
            })
          : null;
      const to = expandedRecordPath(appName, objects, path, pageTrail);
      if (!to) return;
      // The drawer closes: the page it opens may be drawn by this same view.
      setRoot(null);
      clearRestored();
      pageTab.current = null;
      navigate(to);
    },
    [appName, objects, pageObjectName, pageRecordId, pageTitle, location.search, navigate, clearRestored],
  );

  const rootDef = root ? objects.find((o) => (o as { name?: unknown } | null)?.name === root.objectName) : undefined;
  // The pane's own width (objectstack#27545): an authored width or size
  // bucket, else the side preview's 460 (`recordPaneWidth`, objectstack#36149).
  const rootNavigation = (rootDef as { navigation?: unknown } | undefined)?.navigation;
  const rootWidth = recordPaneWidth(rootNavigation, rootDef);

  return (
    <RecordDrawerContext.Provider value={api}>
      {children}
      <RecordStackDrawer
        stack={stack}
        open={!!root}
        width={rootWidth}
        storageKey={root ? recordPreviewWidthKey(root.objectName, rootNavigation) : undefined}
        objects={objects}
        onClose={close}
        onOpenAsPage={openAsPage}
        renderRecord={renderRecord}
      />
    </RecordDrawerContext.Provider>
  );
}
