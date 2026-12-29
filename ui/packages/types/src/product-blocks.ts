/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/types - Product-page blocks
 *
 * The TypeScript twin of `zod/product-blocks.zod.ts` (objectui#12197): the
 * product-neutral blocks `@object-ui/app-shell` registers for pages a product
 * composes as metadata — `hero`, `stat`, `usage-bar`, `checklist`,
 * `tile-grid`, `row-table` and `avatar-stack` (ADR-0060 rule 2: a generic
 * block, named for what it draws).
 *
 * `@objectstack/spec` has no `ComponentPropsMap` row for these blocks, so
 * nothing is read by reference: every member below is a key the block's
 * renderer reads, and no other. The members' meanings and defaults are the
 * registrations' `inputs` descriptions (`console/blocks/productBlocks.tsx`).
 *
 * ## Copy is the page's
 *
 * Every authored string is a plain string or an inline translation map
 * (`I18nLabel`), resolved in the viewer's language. objectui's bundles carry
 * only a block's chrome (the copy affordance's accessible name).
 *
 * ## Bound values
 *
 * A block may carry the spec's API binding as its `dataSource`
 * (`ElementApiDataSource`). The value it selects is the `data` root of the
 * block's expression holes, so a member that may come from the response is
 * also accepted as a `${…}` hole: `used: '${data.storage.usedMb}'`. The zod
 * arms accept exactly one hole as the whole string there; this face states it
 * as `string`, which is as close as a type can say.
 *
 * The parity pairs are `product-blocks.zod.ts#…` in
 * `__tests__/zod-mirror-parity.test.ts`.
 *
 * @module product-blocks
 * @packageDocumentation
 */

import type { ElementApiDataSource, I18nLabel } from '@objectstack/spec/ui';
import type { BaseSchema, SchemaNode } from './base.js';
import type { ExpressionWire } from './expression.js';
import type { BreakpointName } from './mobile.js';

/** A whole-string `${…}` hole, evaluated against the block's bound `data`. */
export type ProductBlockExpressionHole = string;

/**
 * Who or what an avatar stands for: the `name` its letters are drawn from and
 * its picture's `src`, when it has one. `hero`'s `avatar` and each
 * `avatar-stack` item.
 */
export interface ProductBlockAvatar {
  /** The name: the avatar's letters and its accessible name. */
  name: string;
  /** The picture's URL; the letters are drawn when omitted. */
  src?: string;
}

/** `hero`'s props bag. */
export interface HeroBlockProps {
  title: I18nLabel;
  /**
   * An avatar before the heading: the picture, else the name's first letter.
   * `shape` is the `avatar` component's own key: a `circle` when omitted, or a
   * `square` with rounded corners, which leaves a logo's corners in the picture.
   */
  avatar?: ProductBlockAvatar & { shape?: 'circle' | 'square' };
  subtitle?: I18nLabel;
  meta?: string;
  status?: I18nLabel;
  statusTone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  primary?: SchemaNode;
  secondary?: SchemaNode;
}

/** `hero` — the page-top card of a product page. */
export interface HeroBlockSchema extends BaseSchema {
  type: 'hero';
  properties: HeroBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}

/** `stat`'s props bag. */
export interface StatBlockProps {
  label: I18nLabel;
  value: number | string;
  hint?: I18nLabel;
}

/** `stat` — one labelled figure. */
export interface StatBlockSchema extends BaseSchema {
  type: 'stat';
  properties: StatBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}

/** `usage-bar`'s props bag. */
export interface UsageBarBlockProps {
  label: I18nLabel;
  used: number | ProductBlockExpressionHole;
  limit?: number | ProductBlockExpressionHole;
  unit?: I18nLabel;
}

/** `usage-bar` — how much of a limit is used, as a bar. */
export interface UsageBarBlockSchema extends BaseSchema {
  type: 'usage-bar';
  properties: UsageBarBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}

/** One `checklist` item. */
export interface ChecklistBlockItem {
  label: I18nLabel;
  done: boolean | ProductBlockExpressionHole;
  action?: SchemaNode;
}

/** `checklist`'s props bag. */
export interface ChecklistBlockProps {
  items: ChecklistBlockItem[];
  collapsedWhenDone?: boolean;
}

/** `checklist` — steps that tick as they are done. */
export interface ChecklistBlockSchema extends BaseSchema {
  type: 'checklist';
  properties: ChecklistBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}

/** One `tile-grid` tile. */
export interface TileGridBlockItem {
  label: I18nLabel;
  href: string;
  icon?: string;
  caption?: I18nLabel;
}

/** `tile-grid`'s trailing "add" tile. */
export interface TileGridBlockAddTile {
  label: I18nLabel;
  href: string;
}

/** A `tile-grid` column count: the counts the block maps to a column class. */
export type TileGridColumnCount = 1 | 2 | 3 | 4 | 5 | 6;

/** `tile-grid`'s props bag. */
export interface TileGridBlockProps {
  items: TileGridBlockItem[] | ProductBlockExpressionHole;
  addTile?: TileGridBlockAddTile;
  /**
   * Lay the tiles out in columns that fill the row: one count at every width,
   * or counts keyed by breakpoint (`{ xs: 3, md: 4 }`). The tiles wrap at
   * their own width when omitted.
   */
  columns?: TileGridColumnCount | Partial<Record<BreakpointName, TileGridColumnCount>>;
  /** What a tile with no `icon` draws: a generic icon (`icon`, the default) or its label's first letter. */
  fallback?: 'icon' | 'letter';
  /** Drawn in place of the tiles, the add tile included, when `items` is an empty list: a node, or a plain string drawn as one muted line. */
  empty?: SchemaNode;
}

/** `tile-grid` — the console home's launcher tiles, as a block. */
export interface TileGridBlockSchema extends BaseSchema {
  type: 'tile-grid';
  properties: TileGridBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}

/**
 * One `row-table` column — `resultDialog.fields`' `path` / `label` / `format`
 * vocabulary, with `date`, `datetime`, `enum` and `badge` this block's own formats.
 */
export interface RowTableColumn {
  /** Dotted path into one row, e.g. `owner.name`. */
  path: string;
  label: I18nLabel;
  /**
   * `text` as written (the default), `date` as a day, `datetime` as an
   * instant, `enum` through `enum`, `badge` as a status chip coloured by
   * `tones`.
   */
  format?: 'text' | 'date' | 'datetime' | 'enum' | 'badge';
  /** For `format: 'enum'` (required) or `'badge'` (optional): the label drawn for each value. */
  enum?: Record<string, I18nLabel>;
  /**
   * For `format: 'badge'`: each value's tone (ADR-0167 D5). A value the map
   * does not name is drawn `neutral`.
   */
  tones?: Record<string, 'neutral' | 'info' | 'success' | 'warning' | 'danger'>;
  /**
   * A muted second line under the value (objectstack#41731): 1 to 4 parts
   * joined by " · ", drawn only when one part has a value.
   */
  secondary?: RowTableSecondaryPart[];
}

/** One part of a `row-table` column's second line: a row value, led by an optional word. */
export interface RowTableSecondaryPart {
  /** Dotted path into one row, e.g. `disabled.byName`. */
  path: string;
  /** The word drawn before the value (`Turned off by`). */
  label?: I18nLabel;
  /** `text` as written (the default), `date` as a day, or `datetime` as an instant. */
  format?: 'text' | 'date' | 'datetime';
}

/**
 * One input a `row-table` row action collects before it runs
 * (objectstack#41731), drawn in the action's dialog under its question.
 */
export interface RowTableRowActionParam {
  /** The request body key it fills; never a `values` or `bodyExtra` key. */
  name: string;
  label: I18nLabel;
  /** `text` one line, `textarea` several lines, `tags` a list of strings. */
  type: 'text' | 'textarea' | 'tags';
  /** An empty required input holds the dialog open. */
  required?: boolean;
  placeholder?: I18nLabel;
  helpText?: I18nLabel;
  /** A dotted path into the row whose value the input starts with (`tags`: a list of strings). */
  defaultFrom?: string;
}

/**
 * One `row-table` row action (objectstack#40180): an entry of the row's
 * trailing "⋮" menu, run through the page's action runner.
 */
export type RowTableRowAction = RowTableRequestRowAction | RowTableObjectRowAction;

/**
 * A row action that runs an action an object declares (objectstack#41401), on the
 * `object` record whose id the row holds at `recordId`. The declaration carries the
 * rest: confirmation, inputs, result dialog, success message, permissions.
 */
export interface RowTableObjectRowAction {
  /** A snake_case id, unique in the block. */
  name: string;
  type: 'object_action';
  /** The object that declares the action. */
  object: string;
  /** The declared action's `name`. */
  action: string;
  /** A dotted path into the row: the id of the `object` record the action runs on. */
  recordId: string;
  /** The menu entry's text; the declared action's own label when omitted. */
  label?: I18nLabel;
  /** CEL over the row as `record`; every row that holds an id offers it when omitted. */
  visible?: ExpressionWire;
}

/** A row action the page writes out itself: the page button's `url` or `api` action. */
export interface RowTableRequestRowAction {
  /** A snake_case id, unique in the block. */
  name: string;
  label: I18nLabel;
  /** CEL over the row as `record` (`record.source == 'marketplace'`); every row offers it when omitted. */
  visible?: ExpressionWire;
  /** `url` opens `target`; `api` sends a `POST` to it. */
  type: 'url' | 'api';
  /** A URL or an API path; may carry `${ctx.record.FIELD}` tokens from the row. */
  target: string;
  /** For `type: 'api'`: the request body, `{ key: dotted row path }`. */
  values?: Record<string, string>;
  /**
   * For `type: 'api'`: constant request body fields, `{ key: value }`, sent beside `values` (objectstack#41479).
   * The object action's `bodyExtra` key. A key may not also be a `values` key or an input's `name`.
   */
  bodyExtra?: Record<string, unknown>;
  /** Asked before the action runs; with `params`, the question heading the input dialog. */
  confirmText?: I18nLabel;
  /**
   * For `type: 'api'`: the success toast's text, in place of "“LABEL” completed" (objectstack#41403).
   * `{{ record.FIELD }}` holes read the row, `{{ result.FIELD }}` the answer.
   */
  successMessage?: I18nLabel;
  /**
   * For `type: 'api'`: a dotted path into the answer (`adminAccessNote`), rooted where `{{ result.FIELD }}`
   * is (objectstack#41478). A string there is the success toast's text, as plain text; without one the toast
   * says `successMessage`, else "“LABEL” completed".
   */
  resultMessage?: string;
  /**
   * `danger`: the menu entry is drawn destructive and the confirmation asks with a destructive confirm
   * button (objectstack#41480). The object action's `variant` key, its one value a menu entry draws.
   */
  variant?: 'danger';
  /** For `type: 'api'`: inputs the person fills in first, sent beside `values` and `bodyExtra`. */
  params?: RowTableRowActionParam[];
}

/** `row-table`'s props bag. */
export interface RowTableBlockProps {
  rows: Array<Record<string, unknown>> | ProductBlockExpressionHole;
  columns: RowTableColumn[];
  emptyLabel?: I18nLabel;
  /** Actions on each row, in a trailing "⋮" menu (objectstack#40180). */
  rowActions?: RowTableRowAction[];
  /** Drawn in place of the menu on a row that offers no action; only beside `rowActions`. */
  rowActionsFallback?: I18nLabel;
}

/** `row-table` — the rows a bound list holds, as a table. */
export interface RowTableBlockSchema extends BaseSchema {
  type: 'row-table';
  properties: RowTableBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}

/** `avatar-stack`'s props bag. */
export interface AvatarStackBlockProps {
  items: ProductBlockAvatar[] | ProductBlockExpressionHole;
  /** How many avatars are drawn before the `+N` count; 5 when omitted. */
  maxVisible?: number;
  /** The whole count, when `items` holds only the first few; the list's length when omitted. */
  total?: number | ProductBlockExpressionHole;
  /** The stack's accessible name, e.g. "Members". */
  label?: I18nLabel;
}

/** `avatar-stack` — overlapping avatars, then a count of the rest. */
export interface AvatarStackBlockSchema extends BaseSchema {
  type: 'avatar-stack';
  properties: AvatarStackBlockProps;
  dataSource?: ElementApiDataSource;
  body?: never;
  children?: never;
}
