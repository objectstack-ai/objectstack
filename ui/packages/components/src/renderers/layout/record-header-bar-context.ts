/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import type { RecordHeaderDrawnActions } from './record-header-drawn-actions';

/**
 * The record's one-row header (objectstack#35593): the bar a host draws at the
 * top of a record — the page's top bar, the pane's — offers two places, and
 * `page:header` draws into them instead of drawing a second row under the bar.
 * The record's name and its tags go to `titleSlot`, its one button group to
 * `actionSlot`, each through a portal, so the header keeps the record's
 * contexts (`RecordContext`, the record's `ActionProvider`).
 *
 * The header says it took the bar with `claim(true)` once it draws there, and
 * `claim(false)` when it stops, so a host draws its own record crumb only
 * while no header holds the bar: a page with no `page:header` keeps the bar's
 * breadcrumb. `claim` must be a stable function.
 *
 * `null` (the default): no bar, and the header draws its own row as before.
 */
export interface RecordHeaderBar {
  /** Where the record's name and tags go; `null` until the host's element mounts. */
  titleSlot: HTMLElement | null;
  /** Where the record's button group goes; `null` until the host's element mounts. */
  actionSlot: HTMLElement | null;
  /** The header took the bar (`true`) or gave it back (`false`). */
  claim(claimed: boolean): void;
  /**
   * The bar is a side preview's (objectstack#36149, objectstack#36201): the
   * record's name comes first. The row draws at most ONE labelled action —
   * the page's primary — and the host's buttons (Edit) go into the `⋯` with
   * the rest, in their order; that one action folds into the `⋯` too while
   * the name has less than 16 characters' room and is cut. No copy-id icon
   * follows the name: a host that offers the copy does so in its `⋯`. The
   * name's full text is its tooltip. A state's own levers (an approval's
   * approve / reject) are drawn as the state draws them. A child list's tab
   * under the bar draws one row per record (its title and one summary line),
   * the phone's card rows, instead of a table. Absent: a page's bar, as
   * before.
   */
  preview?: boolean;
}

export const RecordHeaderBarContext = React.createContext<RecordHeaderBar | null>(null);

/** The open state of the record header's `⋯`, spread on the menu that draws it. */
export interface RecordHeaderMoreMenu {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * What the pieces of the record's own button group are, handed to a host's
 * `group` (objectstack#35593).
 */
export interface RecordHeaderGroupParts {
  /**
   * The record's row exactly as the header draws it without a state: its
   * inline buttons and its `⋯`. A state that adds nothing draws this.
   */
  recordRow: React.ReactNode;
  /**
   * The record's actions as `⋯` menu items, every one of them (the host's
   * refresh first, destructive entries last), for a state whose own levers
   * take the row: they go into that state's `⋯` after a separator. `null`
   * when the record has none.
   */
  recordMenuItems: React.ReactNode;
  /**
   * Whether the header's `⋯` is open. A group that draws a `⋯` of its own in
   * the record's place spreads it on that menu, so a menu opened before the
   * state arrived is still open after it.
   */
  moreMenu?: RecordHeaderMoreMenu;
  /** `row` in the header, `bar` on a phone's bottom bar. */
  face: 'row' | 'bar';
}

/**
 * What the record's state puts in its header (objectstack#35593), handed by the
 * host that knows that state (the console's record view, from the record's
 * approval):
 *
 * - `tags` — short tags after the record's name (an approval status, a lock
 *   that the approval does not explain);
 * - `group` — the ONE button group. Called with the record's own pieces, it
 *   returns what the header draws in place of the record's row: the record's
 *   row unchanged, or the state's levers with the record's actions folded
 *   into the group's `⋯` after a separator.
 *
 * `null` (the default): no state, and the header draws the record's row.
 */
export interface RecordHeaderState {
  tags?: React.ReactNode;
  group?: (parts: RecordHeaderGroupParts) => React.ReactNode;
  /**
   * The record's stage tag (objectstack#35891): called with the tag the
   * header draws for the object's stage field, it returns what the header
   * draws in its place — the tag as a menu that moves the record to another
   * stage, for a reader who may. Absent: the tag as it is.
   */
  stage?: (parts: RecordHeaderStageParts) => React.ReactNode;
  /**
   * Whether the header's `⋯` is open, remembered by the host: a header drawn
   * in the place of an earlier one (the object's own page arrives after the
   * default one is drawn) starts from it, so the menu the reader opened is
   * still open. Told each time the reader opens or closes the menu.
   */
  moreMenu?: RecordHeaderMoreMenu;
  /**
   * The name the header gives the record, where the host knows a better one
   * than the object's declared title: a record that stands for another record
   * (an approval request) is named by the record it stands for. Absent, or
   * with an empty `text`: the title the header derives from the object's
   * declaration, unchanged.
   */
  title?: RecordHeaderTitle;
  /**
   * The record scope arrangement the header draws (objectstack#36366), where
   * the host holds it ahead of the object as served: the design mode's staged
   * one. A header that places the object's actions itself (`placedActions:
   * true`) reads it over the object's `actionLayout.record`. Absent: the
   * object's own.
   */
  actionLayout?: { readonly pinned: readonly string[]; readonly more?: readonly string[] };
  /**
   * Told which entries the header draws, in its order (objectstack#43809):
   * the buttons, the `⋯` with the host's refresh, and a state's levers where
   * the state reports them. The console's command palette lists them. Absent:
   * nobody is told.
   */
  drawnActions?: RecordHeaderDrawnActions;
}

/**
 * The host's name for the record (`RecordHeaderState.title`).
 */
export interface RecordHeaderTitle {
  /** The name, as plain text: what the title says and what a reader copies. */
  text: string;
  /**
   * Drawn inside the title's heading in place of `text`, such as a link to the
   * record the name belongs to. Absent: `text`.
   */
  node?: React.ReactNode;
}

/**
 * What the header hands a host's `stage` (objectstack#35891).
 */
export interface RecordHeaderStageParts {
  /** The stage field the tag reads (`detectStatusField`). */
  field: string;
  /** The current stage's option label, as the tag shows it. */
  label: string;
  /** The tag exactly as the header draws it without a host. */
  tag: React.ReactNode;
}

export const RecordHeaderStateContext = React.createContext<RecordHeaderState | null>(null);
