/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record drawer host's context (objectstack#26679): what a record link
 * under a drawer host — a related row, a lookup value — calls to open a record
 * in that drawer, one level down. The host and its stack live in
 * `./recordDrawerStack.tsx`; this module holds only what
 * `RelatedRecordActionsBridge` reads, so the bridge and the drawer do not
 * import each other.
 */

import { createContext, useContext } from 'react';
import { recordOverlayWidthStorageKey } from '@object-ui/components';
import { overlayWidthFor } from '@object-ui/plugin-view/core';

/** What a record link inside a drawer host calls to open a record in place. */
export interface RecordDrawerApi {
  open(
    objectName: string,
    recordId: string | number,
    options?: {
      /** The ids of the rows shown beside the record, in their order. */
      siblings?: ReadonlyArray<string | number>;
      /** The title of the record the link sits on — the level being left. */
      fromTitle?: string;
    },
  ): void;
}

export const RecordDrawerContext = createContext<RecordDrawerApi | null>(null);

/** The nearest record drawer host, or `null` where records open as pages. */
export function useRecordDrawer(): RecordDrawerApi | null {
  return useContext(RecordDrawerContext);
}

/**
 * What the record a pane shows offers about the pane itself
 * (objectstack#27545): 「Open as full page」 for the level it shows — the last
 * item of the record header's `⋯` menu, the way to the page now that the
 * pane's `⤢` maximizes in place. `null` outside a pane.
 */
export interface RecordPaneApi {
  openAsPage(): void;
}

export const RecordPaneContext = createContext<RecordPaneApi | null>(null);

/** The pane the record is drawn in, or `null` on its own page. */
export function useRecordPane(): RecordPaneApi | null {
  return useContext(RecordPaneContext);
}

/**
 * The pane's top bar, as the record drawn in it reaches it (objectstack#27524,
 * Target 7): the bar's slot for the record's panel switches — the right
 * column's ⊟, which only the record knows applies — and where the record says
 * its title for the bar's breadcrumb 「对象 › 记录名」. `null` outside a pane.
 */
export interface RecordPaneBarApi {
  /** The bar's element the record portals its panel switches into; `null` until it mounts. */
  toggleSlot: HTMLElement | null;
  /** The title of the record `recordId` names, once its row has loaded. */
  reportTitle(recordId: string, title: string | undefined): void;
}

export const RecordPaneBarContext = createContext<RecordPaneBarApi | null>(null);

/** The top bar of the pane the record is drawn in, or `null` on its own page. */
export function useRecordPaneBar(): RecordPaneBarApi | null {
  return useContext(RecordPaneBarContext);
}

/**
 * Whether a record of this object opens in the drawer: its object's own way
 * of opening, the drawer unless it declares another (objectstack#26677 — the
 * spec's `NavigationModeSchema` defaults to `drawer`; `page`, `new_window` and
 * `none` keep the record page).
 */
export function opensInRecordDrawer(objectDef: unknown): boolean {
  const mode = (objectDef as { navigation?: { mode?: unknown } } | null | undefined)?.navigation?.mode;
  return mode == null || mode === 'drawer';
}

/**
 * The side preview's width until the reader drags it (objectstack#36149):
 * 460 px — the list beside it keeps its first three columns on a 1440 px
 * window — never wider than the viewport allows.
 */
export const RECORD_PREVIEW_DEFAULT_WIDTH = 'min(92vw, 460px)';

/**
 * The one remembered width of the side preview, every object's
 * (objectstack#36149): a width the reader dragged is kept for the next
 * record, whatever its object, so the preview never changes width from one
 * record to the next. `NavigationOverlay` stores it as `ov:` + this key; the
 * hyphen keeps it apart from every per-object key (`drawer-width:` + an
 * object's snake_case name).
 */
export const RECORD_PREVIEW_WIDTH_KEY = 'drawer-width:record-preview';

/**
 * Where a record pane remembers its dragged width (objectstack#36149): the
 * one shared key ({@link RECORD_PREVIEW_WIDTH_KEY}), unless the object (or
 * the view that opens it) authors the pane's width — a `navigation.size`
 * other than `auto`, or a `navigation.width` (pixel or percent). Such an
 * object keeps its per-object key (`recordOverlayWidthStorageKey`), which it
 * shares with its calendar, gantt, kanban, tree and grid overlays, so a width
 * dragged in another object's preview never takes the place of the author's:
 * it opens at the authored width until a width is dragged in its own pane or
 * in one of those overlays.
 */
export function recordPreviewWidthKey(objectName: string, navigation: unknown): string {
  const nav = navigation as { size?: unknown; width?: unknown } | null | undefined;
  const authored = nav != null && (nav.width != null || (nav.size != null && nav.size !== 'auto'));
  return authored ? recordOverlayWidthStorageKey(objectName) : RECORD_PREVIEW_WIDTH_KEY;
}

/**
 * The record pane's width before any drag (objectstack#36149), the same on
 * the list's preview and on a record page's drawer level: an authored
 * `navigation.width` (pixel or percent) as written, else an authored `size`
 * bucket; `auto`, or no size, is the side preview's 460, whatever the
 * object's field count.
 */
export function recordPaneWidth(navigation: unknown, objectDef: unknown): string | number {
  const nav = navigation as { size?: unknown; width?: string | number | null } | null | undefined;
  if (nav?.width != null) return nav.width;
  const size = nav?.size as Parameters<typeof overlayWidthFor>[0] | null | undefined;
  return !size || size === 'auto' ? RECORD_PREVIEW_DEFAULT_WIDTH : overlayWidthFor(size, objectDef);
}
