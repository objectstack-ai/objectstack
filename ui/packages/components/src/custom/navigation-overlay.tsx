/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * NavigationOverlay
 *
 * A reusable component that renders record detail overlays based on
 * ViewNavigationConfig mode: the drawer (Sheet). `modal` and `popover` were
 * retired from the spec's `NavigationModeSchema` (objectstack#26677), and with
 * them the Dialog and Popover faces: no caller could reach either once the
 * values left metadata. The split pane beside the list retired too
 * (objectstack#28915, maintainer ruling 2026-11-02: 「默认改抽屉，分屏彻底退役，
 * 只留抽屉和整页」): a record opens in the drawer or as the full page.
 *
 * The drawer leaves a list the host hands over (`mainContent`) usable and at
 * its full width (objectstack#27545): over it the drawer draws no dimming
 * overlay and is non-modal, so a click on another row swaps the record
 * instead of closing it. A drawer with no list is the modal sheet over the
 * page, as before.
 *
 * The drawer is a floating card (objectstack#35854): inset 8 px from the
 * viewport's top, right and bottom edges, rounded, with a shadow, never flush
 * with the screen. It has one width state: the full-width 「⤢ maximize in
 * place」 retired with it (a refresh lost it, and the full page is the wide
 * face), so the bar's one ⤢ is the host's `onExpand`, which goes to the page.
 *
 * Works in conjunction with useNavigationOverlay hook from @object-ui/react —
 * the hook manages state while this component handles the visual presentation.
 *
 * What the hook is handed as `objectName` is the block's RECORD SOURCE — the
 * object the clicked rows actually came from — read through the ONE shared
 * reader `resolveRecordSourceObjectName` from `@object-ui/core`
 * (`b041b9c0c`), and never a bare top-level `schema.objectName` in its place
 * (`2ce2612df`). `useNavigationOverlay`'s own doc block carries that rule in
 * full, including the caller with NO data config whose `schema.objectName`
 * already IS its record source; this example follows that block rather than
 * restating it, because a ruling written out twice is a ruling one of whose
 * copies rots — which is exactly what happened to this example (objectui#7787).
 *
 * @example
 * ```tsx
 * import {
 *   resolveRecordSourceConfig,
 *   resolveRecordSourceObjectName,
 * } from '@object-ui/core';
 * import { useNavigationOverlay } from '@object-ui/react';
 * import { NavigationOverlay } from '@object-ui/components';
 *
 * const dataConfig = useMemo(() => resolveRecordSourceConfig(schema), [schema]);
 * const nav = useNavigationOverlay({
 *   navigation: schema.navigation,
 *   objectName: resolveRecordSourceObjectName(schema, dataConfig),
 * });
 *
 * return (
 *   <>
 *     <DataTable onRowClick={nav.handleClick} />
 *     <NavigationOverlay {...nav} title="Record Detail">
 *       {(record) => <RecordDetail record={record} />}
 *     </NavigationOverlay>
 *   </>
 * );
 * ```
 */

import React from 'react';
import { ArrowLeft, Maximize2, X } from 'lucide-react';
import { cn } from '../lib/utils';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '../ui/sheet';
import { usePopperAwareInteractOutside } from './mobile-dialog-content';
import { createSafeTranslation } from '@object-ui/i18n';
import { ActiveListRecordProvider } from './record-list-face';
import { RecordTopBar, RecordTopBarButton, useRecordStepKeys, type RecordTopBarStepper } from './record-top-bar';

/**
 * English defaults for every string this overlay renders as chrome
 * (objectstack#5430, objectstack#5506).
 *
 * `createSafeTranslation` — not the per-call `useSafeTranslate` this file used
 * before — because two of these keys INTERPOLATE (`recordDetailOverlay` takes
 * `{{title}}`) and `useSafeTranslate`'s signature carries no options bag. The
 * defaults map is also what keeps the no-provider path English: `ObjectView`'s
 * unit tests and `e2e/live/inline-edit-polish-2572.spec.ts` address these
 * controls by their English accessible names with no `I18nProvider` mounted.
 */
const OVERLAY_DEFAULT_TRANSLATIONS: Record<string, string> = {
  'common.close': 'Close',
  // The drag handle is a bare `role="separator"` with no visible label, so
  // this literal IS the control to a screen reader.
  'common.resizeDrawer': 'Resize drawer',
  // Default accessible name + tooltip of the bar's one ⤢, the host's page
  // hop (`onExpand`, objectstack#35854). Hosts may override it via the
  // `expandLabel` prop.
  'detail.openAsFullPage': 'Open as full page',
  // The drawer's accessible name when the host passes no `title`. The bar
  // draws no title text (objectstack#26679: the record body names
  // the record), so this is an accessible name only.
  'detail.recordDetail': 'Record Detail',
  // The bar's back control (`onBack`, objectstack#26679).
  'detail.goBack': 'Go back',
  // The bar's previous / next pair (`stepper`, objectstack#26679).
  'detail.previousRecord': 'Previous record',
  'detail.nextRecord': 'Next record',
  // sr-only Sheet description used when the host passes no `description`.
  'detail.recordDetailOverlay': 'Record detail overlay for {{title}}.',
};

/**
 * Probe key is `common.close`: present in all ten packs, so a mounted
 * `I18nProvider` always resolves it and the real `t` is used; with no provider
 * the probe fails and every key above falls back to its English default.
 */
const useOverlayTranslation = createSafeTranslation(
  OVERLAY_DEFAULT_TRANSLATIONS,
  'common.close',
);

/**
 * Navigation mode type — the spec's `NavigationMode` (`drawer | page |
 * new_window | none`, objectstack#26677). The `split` face a host could add
 * retired with objectstack#28915.
 */
export type NavigationOverlayMode =
  | 'page'
  | 'drawer'
  | 'new_window'
  | 'none';

export interface NavigationOverlayProps {
  /** Whether the overlay is open */
  isOpen: boolean;
  /** The selected record */
  selectedRecord: Record<string, unknown> | null;
  /** The navigation mode */
  mode: NavigationOverlayMode;
  /** Close the overlay */
  close: () => void;
  /** Set open state (for the controlled Sheet's onOpenChange) */
  setIsOpen: (open: boolean) => void;
  /**
   * Width of the drawer until the reader drags it. Drawn as given: no floor
   * widens it (objectstack#27545).
   */
  width?: string | number;
  /** Whether navigation is an overlay mode */
  isOverlay: boolean;
  /** Target view/form name from NavigationConfig */
  view?: string;
  /**
   * The drawer's accessible name. It draws no title text — the bar holds
   * controls only (objectstack#26679, maintainer ruling 2).
   */
  title?: string;
  /** The drawer's accessible description (objectstack#26679). */
  description?: string;
  /** CSS class for the overlay container */
  className?: string;
  /**
   * Render function for the overlay content.
   * Receives the selected record.
   */
  children: (record: Record<string, unknown>) => React.ReactNode;
  /**
   * Optional render function for a specific view/form based on `view` prop.
   * When provided, this takes priority over `children` for rendering overlay content.
   * Receives the selected record and the view name.
   */
  renderView?: (record: Record<string, unknown>, viewName: string) => React.ReactNode;
  /**
   * The list the drawer opens records from (objectstack#27545).
   *
   * Drawn whether or not a record is open, always in the same place and at
   * its full width, so opening, stepping and closing never remount or narrow
   * it. The drawer publishes which row is open (`useIsActiveListRecord`, from
   * {@link activeListRecordId}). Pass the same element across renders: an
   * unchanged element is not re-rendered when the open record changes.
   *
   * Without it the drawer is the modal sheet over the page.
   */
  mainContent?: React.ReactNode;
  /**
   * The id of the row in {@link mainContent} the open record came from — the
   * root of a host's in-place stack, not the level it shows (objectstack#27545).
   */
  activeListRecordId?: string | null;
  /**
   * The host's page hop, the bar's one `⤢` (objectstack#35854): the record
   * shown, as the full page. The drawer has no wider state of its own.
   *
   * When omitted, the button is not rendered.
   */
  onExpand?: () => void;
  /**
   * Optional label for the `⤢` host page hop (accessible name & tooltip).
   *
   * When omitted the overlay resolves `detail.openAsFullPage` from the session
   * locale (English when no `I18nProvider` is mounted) — it is no longer a
   * hardcoded English literal (objectstack#5506).
   */
  expandLabel?: string;
  /**
   * Optional storage key for persisting the user's manually-resized drawer
   * width. When provided, the drawer renders a drag
   * handle on its left edge and remembers the resized width in
   * `localStorage` across sessions. Use a stable, scoped key such as
   * `'drawer-width:lead'` so different objects get independent widths.
   *
   * When omitted, the drag handle is hidden and width is fully controlled
   * by the `width` prop / configured ceiling.
   */
  storageKey?: string;
  /**
   * Retired storage key whose value is migrated into `storageKey` once.
   *
   * ⭐ objectui#9299 item 4: there used to be TWO drag-resize implementations
   * with two different persisted keys and two different floors —
   * `RecordDetailDrawer`'s `objectui.drawerWidth.OBJECT` and this component's
   * `ov:STORAGE_KEY`. They are now one implementation, and a user who had
   * already dragged a gantt / kanban / calendar drawer to their preferred width
   * must keep that width rather than be silently reset to the default. So the
   * first mount that finds no value under `storageKey` adopts the value found
   * under this key, writes it forward, and REMOVES the retired entry — which is
   * what makes the migration one-time rather than a permanent second read: a
   * later double-click reset must not resurrect the old width.
   *
   * Build it with {@link legacyRecordDrawerWidthKey} rather than spelling the
   * prefix again at a call site.
   */
  legacyStorageKey?: string;
  /**
   * One level back (objectstack#26679). When provided the
   * bar draws a `←` control at its left edge and `Esc` calls this instead of
   * closing the drawer: a host that opened a record IN PLACE (a related row,
   * a lookup value) hands it the pop of its stack, so each `←` / `Esc` undoes
   * one click. Absent at the stack's root, where `Esc` closes as before.
   */
  onBack?: () => void;
  /**
   * The left end of the bar after the `←` control: the
   * host's breadcrumb — 「对象 › 记录名」 at the root of a record pane, and one
   * level down the ancestors of the record shown, each one a control that
   * returns to it (objectstack#26679, objectstack#27524 Target 7). Nothing is
   * drawn at the left of the bar when neither this nor {@link onBack} is
   * passed.
   */
  trail?: React.ReactNode;
  /**
   * Previous / next record (objectstack#26679). When passed
   * the bar draws the counter 「3 / 21」 (with `position`; its tooltip names
   * `scope`) and the `↓` `↑` pair (objectstack#27524, Target 7), and `↑` /
   * `↓` / `k` / `j` step through the host's sibling set while no text input,
   * menu or grid has the keyboard. A missing handler draws its control
   * disabled — the ends of the set.
   */
  stepper?: RecordTopBarStepper;
  /**
   * The host's panel switches — the record's right-column ⊟ — drawn in the
   * bar after the step pair and before `⤢` / `✕` (objectstack#27524, Target
   * 7). The pane draws whatever it is handed; whether a switch applies is the
   * host's to decide.
   */
  toggles?: React.ReactNode;
  /**
   * The record header's one-row bar (objectstack#35593): handed the bar's
   * element the record's button group is drawn into, after the step pair.
   */
  actionSlotRef?: React.Ref<HTMLSpanElement>;
  /**
   * Keep the step keys (`↑` / `↓` / `k` / `j`) but draw no counter and no
   * `↓` `↑` pair (objectstack#35593): a drawer over its list shows the list
   * beside it, so its header names neither the place nor the neighbours.
   * objectstack#35853 reversed that: the console's drawer no longer passes
   * it, and draws ↑ ↓ and 「第 N 条，共 M 条」 in its navigation row.
   */
  stepperHidden?: boolean;
  /**
   * The bar's record row (objectstack#35853): the record's icon, name and
   * tags, or the slot the record header portals them into. Handed, the bar
   * is two rows — navigation (`←`, `trail`, ↑ ↓ and the counter; ⤢ and ✕ at
   * the right) over the record (this, the button group, `toggles`).
   */
  recordRow?: React.ReactNode;
}

/**
 * The one `storageKey` spelling every record overlay uses, keyed by object.
 *
 * `NavigationOverlay` prefixes it with `ov:` on the way to `localStorage`, so
 * the stored key is `ov:drawer-width:OBJECT`. After objectui#9299 the five
 * list-type renderers use it, so one object has one remembered overlay width
 * no matter which of them the user resized it on. The console's own record
 * preview (`app-shell`'s `ObjectView` and a record page's drawer) uses it only
 * for an object that authors its drawer's width; every other object's preview
 * shares one key of its own (objectstack#36149), so it no longer shares a
 * width with that object's calendar, gantt, kanban, tree or grid overlay.
 * This helper's spelling is unchanged.
 */
export function recordOverlayWidthStorageKey(objectName: string): string {
  return `drawer-width:${objectName}`;
}

/**
 * The RETIRED per-object key `RecordDetailDrawer` persisted its width under
 * before objectui#9299. Read once, migrated forward, then removed — see
 * {@link NavigationOverlayProps.legacyStorageKey}. ⛔ Nothing writes it.
 */
export function legacyRecordDrawerWidthKey(objectName: string): string {
  return `objectui.drawerWidth.${objectName}`;
}

/**
 * Resolve width to CSS-compatible value
 */
function resolveWidth(width: string | number | undefined): string | undefined {
  if (width == null) return undefined;
  if (typeof width === 'number') return `${width}px`;
  return width;
}

/**
 * The drag range of the pane (objectstack#36149): 380 px to 900 px. Narrower
 * and the body becomes unusable; wider is what the full page is for. A
 * remembered width below it is not used, one above it draws at 900, and the
 * pane never draws wider than the viewport leaves it
 * (`sm:w-[calc(100%-1rem)]`).
 */
const DRAWER_MIN_PX = 380;
const DRAWER_MAX_PX = 900;

/**
 * Whether an `Esc` belongs to the element it was pressed in rather than to the
 * pane: a text field, or an open menu, list box or dialog (which closes itself
 * first and marks the event handled). `pane` is the pane's own dialog — the
 * drawer's sheet — which never owns the key it is asking about.
 */
function escapeOwnedByTarget(target: EventTarget | null, pane?: Element | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) {
    return true;
  }
  const owner = target.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]');
  return !!owner && owner !== pane;
}

/**
 * Whether an `Esc` was pressed inside a region of the record that owns its
 * own `Esc` (`[data-owns-escape]`, such as the record's comment panel), which
 * then acts on it itself. Only a region inside the pane counts.
 */
function escapeOwnedByRegion(target: EventTarget | null, pane?: Element | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  const region = target.closest('[data-owns-escape]');
  return !!region && (!pane || pane.contains(region));
}

/**
 * Whether the pane draws a part of the record that owns EVERY `Esc` the pane
 * hears while it is drawn, wherever the key is pressed
 * (`[data-owns-pane-escape]`: the record's inline edit session, whose Esc
 * ends the edit — objectstack#36472). The pane then holds itself open and
 * leaves the key to it; once the edit ends, the next `Esc` is the pane's.
 */
function escapeOwnedByPaneSession(pane?: Element | null): boolean {
  return !!pane?.querySelector('[data-owns-pane-escape]');
}

/**
 * Pane resize state — drag handle on the edge toward the page, value persisted to
 * localStorage so the same user gets a consistent width across sessions /
 * objects. Returns `null` when storageKey is absent (resize disabled).
 */
function useDrawerResize(
  storageKey: string | undefined,
  legacyStorageKey: string | undefined,
) {
  const [width, setWidth] = React.useState<number | null>(null);
  const draggingRef = React.useRef(false);

  // Restore persisted width on mount — and, once, adopt a width the user had
  // already chosen under the RETIRED key (objectui#9299 item 4).
  //
  // Order matters and is the whole point: the current key wins outright, so a
  // width set since the migration is never overwritten by a stale one. The
  // legacy read only fires when this key holds nothing.
  //
  // ⚠️ `parseInt` is deliberate for the legacy value: that is how
  // `RecordDetailDrawer` read its own key, and reading it with a stricter
  // parser than the writer used would drop widths rather than carry them over.
  //
  // objectstack#36149 — a host that keeps one pane mounted and switches its
  // key (a record page's drawer, from one object's record to another's) gets
  // the width the NEW key holds: a key with no usable width, or no key at
  // all, drops the previous key's width, so the host's own width applies.
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!storageKey) {
      setWidth(null);
      return;
    }
    try {
      const raw = window.localStorage.getItem(`ov:${storageKey}`);
      if (raw) {
        const n = Number(raw);
        setWidth(Number.isFinite(n) && n >= DRAWER_MIN_PX ? n : null);
        return;
      }
      const legacyRaw = legacyStorageKey ? window.localStorage.getItem(legacyStorageKey) : null;
      const legacy = legacyRaw ? parseInt(legacyRaw, 10) : Number.NaN;
      if (!legacyStorageKey || !Number.isFinite(legacy) || legacy < DRAWER_MIN_PX) {
        setWidth(null);
        return;
      }
      setWidth(legacy);
      window.localStorage.setItem(`ov:${storageKey}`, String(legacy));
      // Removing it is what makes this a MIGRATION rather than a permanent
      // second read: after a double-click reset (which clears `ov:`) the old
      // width must stay gone.
      window.localStorage.removeItem(legacyStorageKey);
    } catch {
      // private mode / quota: nothing remembered, the host's width applies
      setWidth(null);
    }
  }, [storageKey, legacyStorageKey]);

  const handleMouseDown = React.useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (!storageKey || typeof window === 'undefined') return;
    e.preventDefault();
    draggingRef.current = true;

    const maxPx = DRAWER_MAX_PX;
    // The drawer stands at the end of the page: the right edge, or the left one
    // in a right-to-left page. The handle is on its other edge.
    const rtl = window.getComputedStyle(e.currentTarget).direction === 'rtl';
    const pane = e.currentTarget.parentElement?.getBoundingClientRect();
    const paneRight = pane?.right || window.innerWidth;
    const paneLeft = pane?.left ?? 0;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(maxPx, Math.max(DRAWER_MIN_PX, rtl ? ev.clientX - paneLeft : paneRight - ev.clientX));
      setWidth(next);
    };
    const onUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      // Persist the latest value (read from state via functional setter to
      // avoid stale closures over the start-of-drag width).
      setWidth((latest) => {
        if (latest != null) {
          try {
            window.localStorage.setItem(`ov:${storageKey}`, String(latest));
          } catch {
            // ignore
          }
        }
        return latest;
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [storageKey]);

  // Double-click handle resets to the host-configured width.
  const handleDoubleClick = React.useCallback(() => {
    if (!storageKey || typeof window === 'undefined') return;
    setWidth(null);
    try {
      window.localStorage.removeItem(`ov:${storageKey}`);
    } catch {
      // ignore
    }
  }, [storageKey]);

  return { width, handleMouseDown, handleDoubleClick, enabled: !!storageKey };
}

/**
 * NavigationOverlay — renders record detail in the configured overlay mode.
 *
 * Supports:
 * - **drawer**: Right-side Sheet panel — non-modal over a `mainContent` list,
 *   which keeps its full width, modal over the page without one
 * - **page / new_window / none**: no record is drawn (the hook navigates); a
 *   `mainContent` is still drawn, in the same place
 */
export const NavigationOverlay: React.FC<NavigationOverlayProps> = ({
  isOpen,
  selectedRecord,
  mode,
  close,
  setIsOpen,
  width,
  view,
  title,
  description,
  className,
  children,
  renderView,
  mainContent,
  activeListRecordId,
  onExpand,
  expandLabel,
  storageKey,
  legacyStorageKey,
  onBack,
  trail,
  stepper,
  toggles,
  actionSlotRef,
  stepperHidden = false,
  recordRow,
}) => {
  // Every chrome string below is locale-driven (objectstack#5430 for the two
  // close affordances, objectstack#5506 for the rest). Must stay above the
  // conditional returns — rules-of-hooks.
  const { t } = useOverlayTranslation();
  const resolvedTitle = title || t('detail.recordDetail');
  // `??` rather than a destructuring default so the semantics are unchanged
  // for hosts that pass the prop: a default parameter also only fires on
  // `undefined`.
  const resolvedExpandLabel = expandLabel ?? t('detail.openAsFullPage');
  // sr-only Sheet description for the drawer below.
  const overlayDescription = t('detail.recordDetailOverlay', { title: resolvedTitle });
  const paneMode = mode === 'drawer';
  // Keep hooks above all conditional returns. Opening a record changes
  // selectedRecord from null to an object, but hook order must stay stable.
  const resize = useDrawerResize(
    paneMode ? storageKey : undefined,
    paneMode ? legacyStorageKey : undefined,
  );
  // The list is drawn in every mode, in one place, so a host that hands it
  // over never remounts it when the mode changes.
  const hasList = mainContent != null;
  const shown = paneMode && isOpen && !!selectedRecord;
  const handleInteractOutside = usePopperAwareInteractOutside();
  useRecordStepKeys(paneMode && shown, stepper);
  // `Esc`: below the stack's root it goes back one level, at the root it
  // closes. The drawer's dialog layer asks the same through `onEscapeKeyDown`
  // below.
  const handleEscape = () => {
    if (onBack) onBack();
    else close();
  };
  // The drawer's dialog layer hears `Esc` on the document in the capture
  // phase, before any field in the record does, so it asks itself whether
  // the key is the drawer's: a key already handled, or pressed where a field
  // or a menu owns it, is not. It still holds the sheet open — left
  // unprevented, the layer would dismiss the whole drawer on it.
  const sheetRef = React.useRef<HTMLDivElement>(null);
  //
  // A region inside the record that owns its `Esc` (`[data-owns-escape]`: the
  // record's comment panel, objectstack#36075) gets the key at every level,
  // the root too: the drawer holds itself open and leaves the region to act.
  //
  // An edit session drawn in the record (`[data-owns-pane-escape]`,
  // objectstack#36472) gets every key the drawer hears, the root's too: the
  // first `Esc` ends the edit and the drawer stays; the next one is the
  // drawer's again. The drawer's layer only hears the key with nothing open
  // over it, so a popover or menu over the record still closes first.
  const handleDrawerEscape = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (escapeOwnedByRegion(e.target, sheetRef.current) || escapeOwnedByPaneSession(sheetRef.current)) {
      e.preventDefault();
      return;
    }
    if (!onBack) return;
    e.preventDefault();
    if (escapeOwnedByTarget(e.target, sheetRef.current)) return;
    handleEscape();
  };

  // Non-overlay modes draw no record (the hook navigates); only the list.
  if (!paneMode && !hasList) {
    return null;
  }

  // Pane width policy: the reader's dragged width, bounded by the drag range
  // even when it was remembered at a wider viewport; otherwise the host's
  // width as given.
  const paneWidthCss = resize.width != null
    ? `${Math.min(resize.width, DRAWER_MAX_PX)}px`
    : resolveWidth(width) ?? '42rem';
  const widthStyle: React.CSSProperties = {
    ['--ov-w' as any]: paneWidthCss,
  };

  // Use renderView when both renderView and view are provided; otherwise fallback to children
  const renderContent = (record: Record<string, unknown>) => {
    if (renderView && view) {
      return renderView(record, view);
    }
    return children(record);
  };

  /* Drag-resize handle — only rendered on sm+ (mobile uses full viewport so
     there's nothing meaningful to resize). The
     4px-wide invisible hit-area sits flush with the pane's edge toward the page; the
     visible 1px tint reacts on hover so users discover the affordance.
     Double-click resets to the configured default. */
  const resizeHandle = resize.enabled ? (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('common.resizeDrawer')}
      onMouseDown={resize.handleMouseDown}
      onDoubleClick={resize.handleDoubleClick}
      className="hidden sm:block absolute start-0 top-0 bottom-0 z-30 w-1 cursor-col-resize touch-none bg-transparent hover:bg-primary/40 active:bg-primary/60 transition-colors"
    />
  ) : null;

  // ✕ closes the whole path.
  const closeLabel = t('common.close');

  /* The bar — the record's top bar (objectstack#27524, Target 7, after
     objectstack#26679): the left end holds `←` and the host's breadcrumb; the
     right end the counter and ↓ ↑, the host's panel switches, then ⤢ and ✕.
     With a `recordRow` it is two rows (objectstack#35853): ✕, `←`, the
     breadcrumb, ↑ ↓ and the counter over the record, ⤢ at the right of the
     first (✕ moved to the left by objectstack#36557). The bar carries no
     comments switch: the record's comments live on its full page, whose own
     bar draws the switch (objectstack#36410). */
  const bar = (
    <RecordTopBar
      leadingTestId="record-drawer-leading"
      leading={
        <>
          {onBack && (
            <RecordTopBarButton label={t('detail.goBack')} onClick={onBack}>
              <ArrowLeft className="h-3.5 w-3.5" />
            </RecordTopBarButton>
          )}
          {trail}
        </>
      }
      stepper={stepperHidden ? undefined : stepper}
      actionSlotRef={actionSlotRef}
      record={recordRow}
      toggles={toggles}
      frame={
        onExpand ? (
          <RecordTopBarButton label={resolvedExpandLabel} onClick={() => onExpand()} data-testid="record-pane-open-page">
            <Maximize2 className="h-3.5 w-3.5" />
          </RecordTopBarButton>
        ) : undefined
      }
      close={
        <RecordTopBarButton label={closeLabel} onClick={close}>
          <X className="h-3.5 w-3.5" />
        </RecordTopBarButton>
      }
    />
  );

  // --- Drawer (Sheet) ---
  // Over a list the host handed over, non-modal and undimmed
  // (objectstack#27545): the list stays readable and clickable, so an outside
  // click — another row, the toolbar — never dismisses it; ✕ and `Esc` do.
  // With no list it is the modal sheet over the page it always was.
  const drawer = paneMode && selectedRecord ? (
    <Sheet open={isOpen} onOpenChange={setIsOpen} modal={!hasList}>
      <SheetContent
        side="right"
        hideOverlay={hasList}
        onInteractOutside={hasList ? (e) => e.preventDefault() : handleInteractOutside}
        // Suppress Radix's default auto-focus on open. The overlay is for
        // browsing/inspecting a record, not for immediate keyboard entry, so
        // auto-focusing the Close button (or the first focusable child)
        // flashes a focus ring on mount which feels jarring. Keyboard users
        // still Tab in normally.
        //
        // This came in with objectui#9299's chrome de-duplication: it was
        // `RecordDetailDrawer`'s behaviour, reasoned and deliberate, and the
        // ruling makes this component the ONE drawer. Converging on the
        // documented choice rather than dropping it is what "one shared
        // overlay shell" has to mean when the two shells disagreed.
        onOpenAutoFocus={(e) => e.preventDefault()}
        // objectstack#26679 — below the root of an in-place stack, `Esc` goes
        // back one level. Only the root's `Esc` closes. objectstack#28156 — a
        // field's `Esc` stays the field's ({@link escapeOwnedByTarget}).
        // objectstack#36075 — at every level, a region's `Esc` stays the
        // region's ({@link escapeOwnedByRegion}). objectstack#36472 — while
        // the record is being edited, `Esc` ends the edit
        // ({@link escapeOwnedByPaneSession}).
        onEscapeKeyDown={handleDrawerEscape}
        ref={sheetRef}
        className={cn(
          // Mobile: full width (no inline cap, no max-w from base sheet).
          // sm+: honor the pane width via the `--ov-w` CSS var, as a floating
          // card (objectstack#35854): 8 px clear of the viewport's top, end
          // and bottom edges, rounded and shadowed, its own border all round.
          // The host's className still wins on more specific tokens.
          'w-screen max-w-none sm:w-[calc(100%-1rem)] sm:max-w-[var(--ov-w,42rem)] p-0 flex flex-col gap-0 overflow-hidden',
          'sm:inset-y-2 sm:end-2 sm:h-auto sm:rounded-xl sm:border sm:shadow-2xl',
          // Hide shadcn Sheet's auto-rendered close (X) — it's the LAST
          // direct <button> child of SheetContent. We render our own close
          // inside the header so it sits in a single button cluster.
          '[&>button:last-of-type]:hidden',
          mode === 'drawer' && className,
        )}
        style={widthStyle}
        data-record-drawer-card=""
      >
        {resizeHandle}
        <SheetHeader className="shrink-0 gap-0 space-y-0 p-0 text-start">
          {/* The title and description stay for assistive technology only
              (Radix requires the title). */}
          <SheetTitle className="sr-only">{resolvedTitle}</SheetTitle>
          <SheetDescription className="sr-only">
            {description || overlayDescription}
          </SheetDescription>
          {bar}
        </SheetHeader>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {renderContent(selectedRecord)}
        </div>
      </SheetContent>
    </Sheet>
  ) : null;

  if (!hasList) return drawer;

  // --- The list under the drawer ---
  // One element across every state — closed, drawer — so the list never
  // remounts and its scroll survives (objectstack#27545), and it keeps its
  // full width whether or not a record is open (objectstack#28915).
  return (
    <>
      <ActiveListRecordProvider recordId={shown ? activeListRecordId ?? null : null}>
        <div
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col"
          data-testid="record-list-host"
        >
          {mainContent}
        </div>
      </ActiveListRecordProvider>
      {drawer}
    </>
  );
};

NavigationOverlay.displayName = 'NavigationOverlay';
