/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The synthesized record page, laid out by the width it has
 * (objectstack#26678; one rule since objectstack#27524, Target 6).
 *
 * The maintainer's ruling on the record-page epic: the drawer and the full
 * page are ONE page at two widths. So the default record page keeps a single
 * description — the tabbed page `buildDefaultPageSchema` synthesizes, which is
 * also what Studio's page-create seeds and what a slotted page fills — and the
 * WIDTH of the container it occupies decides how its content is laid out, by
 * one rule wherever it is drawn (the page, the split pane, the overlay drawer,
 * the maximized pane, a phone):
 *
 *  - a full page with room for a 320 px left column and 400 px of tabs
 *    (objectstack#35890, figure 41, `RECORD_PAGE_PIN_MIN_WIDTH`): the details
 *    pinned to a left column (400 px, the reader may drag it; it narrows on
 *    its own to leave the tabs 400), the other tabs beside it — the tab row
 *    without the details, open on its first tab — each side scrolling on its
 *    own;
 *  - anywhere else (narrower, a drawer, a pane, a phone, a page with no other
 *    tab, or one whose field groups place a related table): the tab row with
 *    the details as its first tab, 「详情」, the open tab drawn the full width.
 *    The field grid takes up to three columns; pinned, one.
 *
 * (Container widths — see the two constants for how they are derived.) The
 * tab row is the details, one tab per related list, 附件, 审批, 动态
 * (objectstack#35595); a page with only the details draws none. A strip the
 * page places (`record:path`, `record:highlights`) sits atop the details.
 * The right rail of summary cards (objectstack#35596) is gone: each tab's
 * count carries what it said (objectstack#35890).
 *
 * ## Why the layout is derived, with one declared exception
 *
 * The tiers are the renderer's. No page template and no node type says
 * "columns", and two object keys alone steer the layout, both ruled
 * exceptions recorded by ADR-0085's Note of 2026-11-27: `pinOverview`
 * (`ObjectSchema.pinOverview`), which keeps the wide full page from pinning
 * the details when it is `false` ({@link recordPagePinsDetails}), and
 * `fieldTabs` (`ObjectSchema.fieldTabs`, objectstack#37802), which draws
 * named field groups as tabs of their own right after the overview (their
 * `fields:<key>` items). Everything else is derived. The spec's page vocabulary is closed inside its own
 * namespaces (`record:*`, `page:*`), so a columns node would be a type an
 * author — or an AI — could write and the spec could not judge, and a Studio
 * seed carrying it would be refused at save. The layout is therefore read off
 * the synthesized page itself, by the stable semantic `value` every tab item
 * carries (`buildDefaultTabs`, objectui#2257): `details` is the 概览 tab
 * (its path and highlights are the strip, the rest the details column),
 * `timeline` (the one stream, objectstack#27055) is the 动态 tab, each
 * `fields:<key>` is a field tab (objectstack#37802), each `field:FIELD` a
 * long-text field's tab (objectstack#40473), and each
 * `related:object.field`, `approvals` and `attachments` is a tab of its own
 * (objectstack#35595; 动态 last, objectstack#34590, unless the served
 * `relatedLists` places it earlier, `timelineAt`, objectstack#41320). The
 * synthesized page has one region (`main`); a page with
 * any other region is not the synthesized page (objectstack#27055 removed the
 * opt-in rail and the `rightRail` slot that used to add an `aside`).
 *
 * A page this module cannot read — no synthesized tab strip, or a tab whose
 * value it does not know (an authored strip) — answers `null`,
 * and the host draws the page as written, tabs and all.
 */

import {
  RECORD_PAGE_FIELD_TAB_PREFIX,
  deriveFieldGroupDetailEntries,
  type ObjectDefLike,
} from './buildDefaultPageSchema';
import { longTextTabFieldOf } from './longTextFieldTabs';
import { relatedListEntryNames } from './relatedListEntry';

/**
 * The console sidebar's width when it is expanded: `SIDEBAR_WIDTH` (16rem) of
 * the sidebar primitive in `@object-ui/components`. Measured on the console
 * (HotCRM contact record page, sidebar expanded, objectstack#27241): the
 * record page root is the window minus this — 1184 px in a 1440 px window.
 * Below 1280 px the console starts with the sidebar collapsed, and a
 * collapsed sidebar is hidden and takes no width
 * (`CONSOLE_SIDEBAR_RAIL_BELOW_WIDTH` in `@object-ui/app-shell`,
 * objectstack#36112, ruling 6973617688 on objectstack#35062), so a 1024 px
 * window gives the root 1024 px; from 1280 px it starts expanded, 1024 px in
 * 1280, and a reader who expands it on a narrower window gets 768 px in 1024.
 * The floors below are derived for the expanded sidebar, so a collapsed one
 * only ever gives the page more room than they assume.
 */
const EXPANDED_SIDEBAR_WIDTH = 256;

/**
 * A container at least this wide lays the default record page out wide:
 * the details field grid at three columns, the right column 380 px, the 动态
 * panel showing five entries (objectstack#27524, Target 6).
 *
 * Derived from the window it must serve, not picked (objectstack#27241, the
 * maintainer's ruling 「1440 窗口（含侧栏）」): a 1440 px window with the
 * sidebar expanded is wide.
 *
 *     1440 (window) − 256 (expanded sidebar) = 1184 px of container
 *     1184 − 64 (headroom: a classic 15–17 px scrollbar, browser zoom
 *                rounding, a sidebar a few px wider) = 1120
 *
 * At 1120 the wide template (`1fr : 380px`, 24 px page padding each side, a
 * 24 px gap) leaves 1120 − 48 − 24 − 380 = 668 px for the details, three
 * fields of ≈ 210 px a row. It stays container-measured: the same page in a
 * drawer is narrow on a wide screen.
 */
export const RECORD_PAGE_WIDE_MIN_WIDTH = 1440 - EXPANDED_SIDEBAR_WIDTH - 64;

/**
 * A container at least this wide lays it out in two columns, details | the
 * right column; a narrower one stacks them.
 *
 * Derived the same way (objectstack#27241): a 1024 px window with the sidebar
 * expanded keeps the right column.
 *
 *     1024 (window) − 256 (expanded sidebar) = 768 px of container
 *     768 − 8 (headroom) = 760
 *
 * At 760 the two-column template (24 px page padding each side, a 24 px gap,
 * the 320 px right column) leaves 760 − 48 − 24 − 320 = 368 px for the
 * details — the narrowest a details section's two-field row stays legible.
 * The default split pane (720 px) is below it, so the pane stacks.
 */
export const RECORD_PAGE_TWO_COLUMN_MIN_WIDTH = 1024 - EXPANDED_SIDEBAR_WIDTH - 8;

/**
 * How the synthesized default record page is laid out at the width it has:
 * `stack` is one column (details, then the right column's panels),
 * `two-column` is details | the right column, `wide` is the same with the
 * wide measures.
 */
export type RecordPageTier = 'stack' | 'two-column' | 'wide';

/**
 * The tier a record page takes in a container `width` CSS pixels wide.
 *
 * Measured on the container the record page occupies, never the viewport: the
 * same page in a drawer is narrow on a wide screen. The rule is the same for
 * an embedded page (the split pane, the overlay drawer, the maximized pane):
 * only its width counts. An unknown width (zero or not a number — no layout
 * yet, or a test environment) is the narrowest tier, the stack: it draws every
 * block in one column and assumes no room it was not measured to have.
 */
export function recordPageTierFor(width: number): RecordPageTier {
  if (!(width > 0)) return 'stack';
  if (width >= RECORD_PAGE_WIDE_MIN_WIDTH) return 'wide';
  if (width >= RECORD_PAGE_TWO_COLUMN_MIN_WIDTH) return 'two-column';
  return 'stack';
}

/**
 * Whether a tier is one that drew the right rail beside the details.
 *
 * @deprecated No tier draws a right rail since objectstack#35890; the pinned
 * layout is {@link recordPagePinsDetails}. Kept, answering as it did, for a
 * caller that still reads it.
 */
export function recordPageTierHasRightColumn(tier: RecordPageTier | null | undefined): boolean {
  return tier === 'two-column' || tier === 'wide';
}

/** The pinned left column's width when the reader never dragged it (objectstack#35890). */
export const RECORD_PAGE_DETAILS_WIDTH = 400;
/**
 * The narrowest the pinned left column gets, dragged or yielding room to the
 * tabs beside it (objectstack#35890).
 */
export const RECORD_PAGE_DETAILS_MIN_WIDTH = 320;
/** The least the pinned layout keeps for the tabs beside the left column. */
export const RECORD_PAGE_TABS_MIN_WIDTH = 400;
/** The gap between the pinned left column and the tabs; the drag handle sits in it. */
export const RECORD_PAGE_PINNED_GAP = 24;

/**
 * The narrowest page content (inside the page's padding) that pins the
 * details (objectstack#35890): the narrowest left column, the gap and the
 * least the tabs keep. ONE rule decides both whether the page pins and how
 * wide the left column is ({@link clampDetailsWidth}): a narrower page — a
 * window without room, or a page the comment panel narrowed — keeps the
 * details as its first tab.
 */
export const RECORD_PAGE_PIN_MIN_WIDTH =
  RECORD_PAGE_DETAILS_MIN_WIDTH + RECORD_PAGE_PINNED_GAP + RECORD_PAGE_TABS_MIN_WIDTH;

/**
 * Whether the synthesized record page pins its details to a left column, the
 * other tabs beside it (objectstack#35890, figure 41): only on a full page (a
 * drawer or a pane keeps the details as its first tab), only when its content
 * is at least {@link RECORD_PAGE_PIN_MIN_WIDTH} wide, only when the page has
 * another tab to put beside them, and never when a field group places a
 * related table among the fields (objectstack#35889) — a table does not fit
 * the left column, so that page keeps the details as its full-width first tab.
 * Judged on the overview as drawn: a table a field tab draws
 * (`fieldTabs` naming its placing group, objectstack#41075) is not among the
 * details, so it leaves the page free to pin.
 * An unknown width (zero or not a number) never pins.
 *
 * `pinOverview` is the object's declaration (`ObjectSchema.pinOverview`,
 * ADR-0085's Note of 2026-11-27): `false` never pins, so the details stay the
 * page's first tab; absent or `true` leaves the decision derived as above.
 */
export function recordPagePinsDetails(
  contentWidth: number,
  columns: (Pick<DefaultPageColumns, 'details' | 'timeline' | 'related'> & Pick<Partial<DefaultPageColumns>, 'fieldTabs' | 'longTextTabs'>) | null | undefined,
  fullPage: boolean,
  pinOverview?: boolean,
): boolean {
  if (pinOverview === false) return false;
  if (!fullPage || !columns || !(contentWidth >= RECORD_PAGE_PIN_MIN_WIDTH)) return false;
  // A field tab (objectstack#37802) is another tab to put beside the details.
  // So is a long-text field's tab (objectstack#40473).
  if (
    columns.timeline.length === 0 && columns.related.length === 0
    && !(columns.fieldTabs?.length) && !(columns.longTextTabs?.length)
  ) return false;
  return relatedListIdsIn(columns.details).length === 0;
}

/**
 * The width the pinned left column takes in page content `contentWidth` CSS
 * px wide, from the reader's dragged `width` (absent: {@link
 * RECORD_PAGE_DETAILS_WIDTH}): never under {@link
 * RECORD_PAGE_DETAILS_MIN_WIDTH}, and yielding to the tabs beside it, which
 * keep at least {@link RECORD_PAGE_TABS_MIN_WIDTH} — the left column narrows
 * on its own when room is short, and takes the asked width back when it
 * returns. An unknown content width keeps the width asked, clamped from
 * below.
 */
export function clampDetailsWidth(width: number | undefined, contentWidth: number): number {
  const asked = typeof width === 'number' && Number.isFinite(width) ? width : RECORD_PAGE_DETAILS_WIDTH;
  const max = contentWidth > 0
    ? contentWidth - RECORD_PAGE_PINNED_GAP - RECORD_PAGE_TABS_MIN_WIDTH
    : Number.POSITIVE_INFINITY;
  return Math.round(Math.max(RECORD_PAGE_DETAILS_MIN_WIDTH, Math.min(asked, max)));
}

/**
 * The 动态 tab's id in the host's `?related=` (objectstack#27524, Target 5):
 * the 动态 panel's 「查看全部 N 条 →」 opens it, beside the related lists'
 * `object.field` ids. Never an `object.field`, so it names no related list.
 */
export const RECORD_PAGE_TIMELINE_PANEL = 'timeline';

/**
 * Where a synthesized tab's blocks land: the details column, the 动态 panel
 * (`timeline`, the last panel of the right column, objectstack#34590), the
 * related panels before it, or a field tab of its own (`fields`,
 * objectstack#37802), or a long-text field's tab (`longText`, objectstack#40473).
 */
export type RecordPageColumn = 'details' | 'timeline' | 'related' | 'fields' | 'longText';

/**
 * The column a synthesized tab lands in, by the tab's stable `value`; `null`
 * for a value the synthesizer does not emit.
 *
 * Every value `buildDefaultTabs` can produce has a row here, and the test
 * beside this module enumerates them from a maximal synthesis, so a new tab
 * added to the synthesizer without a column fails there instead of silently
 * drawing the whole page as its tab strip.
 */
export function recordPageColumnOfTab(value: unknown): RecordPageColumn | null {
  if (typeof value !== 'string') return null;
  if (value === 'details') return 'details';
  // `timeline` is the one stream (objectstack#27055); `activity` / `history`
  // are the values a pre-v3 strip carried, kept so such a page still lays out.
  if (value === 'timeline' || value === 'activity' || value === 'history') return 'timeline';
  if (value === 'related' || value.startsWith('related:')) return 'related';
  if (value === 'approvals' || value === 'attachments') return 'related';
  // objectstack#37802 — `fields:<key>`, a tab of the object's `fieldTabs`.
  if (value.startsWith(RECORD_PAGE_FIELD_TAB_PREFIX) && value.length > RECORD_PAGE_FIELD_TAB_PREFIX.length) return 'fields';
  // objectstack#40473 — `field:FIELD`, a long-text field's tab.
  if (longTextTabFieldOf(value) !== undefined) return 'longText';
  return null;
}

/**
 * One field tab of the synthesized page (objectstack#37802, the object's
 * `fieldTabs`): its `fields:<key>` id, its title and icon (its first group's,
 * as the page item carries them, untranslated), the field groups its sections
 * name in order, and its body (`record:details` nodes).
 */
export interface RecordPageFieldTab {
  id: string;
  label: unknown;
  icon?: string;
  groups: string[];
  /**
   * objectstack#41075 — the relationship ids (`object.field`) of the related
   * tables the tab draws: the tables of the groups it names that place one
   * (`fieldGroups[].relatedList`). The record's body tables, as the
   * overview's are. Absent on a hand-built partition, read as none.
   */
  tables?: string[];
  children: any[];
}

/**
 * One long-text field's tab of the synthesized page (objectstack#40473): its
 * `field:FIELD` id, the field, its title (the field's label as the page item
 * carries it, untranslated) and its body (one `record:details` node). The
 * tab row draws these tabs first, ahead of every other tab, in the strip's
 * order (ruling 7535965032).
 */
export interface RecordPageLongTextTab {
  id: string;
  field: string;
  label: unknown;
  children: any[];
}

/** The synthesized record page, partitioned for its layout. */
export interface DefaultPageColumns {
  /**
   * The record header: every node the page places before its tab strip
   * (`page:header`, the actions / alerts slots) but the strip below. The same
   * nodes an authored strip draws above it — one header for every tier.
   */
  header: any[];
  /**
   * The highlight strip and the stage path the page places before its tab
   * strip (`record:highlights`, `record:path`), in their order. objectstack#35595:
   * they are the 概览 tab's, drawn at its top across the whole width, and on no
   * other tab.
   */
  strip: any[];
  /** The Details tab's body. */
  details: any[];
  /**
   * The Timeline tab's stream (objectstack#27055), after any node the page
   * places below its strip: the 动态 panel's blocks (objectstack#27524).
   */
  timeline: any[];
  /** Related lists in the strip's order, then Approvals and Attachments. */
  related: any[];
  /**
   * How many of the `related` nodes the strip places before the stream's
   * tab (`timeline`), when the served `relatedLists` places that tab among
   * them (objectstack#41320). Absent, the stream's tab closes the row
   * (objectstack#34590): undeclared, unlisted, or listed after every related
   * node.
   */
  timelineAt?: number;
  /**
   * The field tabs (objectstack#37802), in the strip's order: right after the
   * overview, before the related tabs. Absent on a hand-built partition, read
   * as none.
   */
  fieldTabs?: RecordPageFieldTab[];
  /**
   * The long-text field tabs (objectstack#40473), in the strip's order.
   * Absent on a hand-built partition, read as none.
   */
  longTextTabs?: RecordPageLongTextTab[];
}

type PageNode = Record<string, any>;

const asNode = (value: unknown): PageNode | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as PageNode) : null;

const nodeList = (value: unknown): any[] => (Array.isArray(value) ? value.filter((n) => n != null) : []);

/** The node types the 概览 tab draws at its top (objectstack#35595). */
const STRIP_NODE_TYPES: ReadonlySet<string> = new Set(['record:highlights', 'record:path']);

const isStripNode = (node: unknown): boolean => STRIP_NODE_TYPES.has(asNode(node)?.type);

/**
 * Partition a synthesized default record page (`buildDefaultPageSchema`'s
 * output, after any host pruning) into its header, details, 动态 and related
 * panels.
 *
 * Reads the page exactly as the synthesizer writes it: one `main` region
 * whose one `page:tabs` node carries its items in the node's `properties`
 * bag (`componentNode`, ADR-0089 D3a). Answers `null` — draw the page as
 * written — for
 * anything else: no `main` region or a second region, no tab strip or more
 * than one, a strip carrying its items elsewhere, an item gated by
 * `visibleWhen`, or an item whose value has no column.
 */
export function buildDefaultPageColumns(page: unknown): DefaultPageColumns | null {
  const regions = nodeList(asNode(page)?.regions);
  if (regions.length !== 1) return null;
  const main = asNode(regions[0]);
  if (!main || main.name !== 'main') return null;
  const components = nodeList(main.components);
  const tabIndexes = components
    .map((node, index) => (asNode(node)?.type === 'page:tabs' ? index : -1))
    .filter((index) => index >= 0);
  if (tabIndexes.length !== 1) return null;
  const tabIndex = tabIndexes[0];
  const items = asNode(asNode(components[tabIndex])?.properties)?.items;
  if (!Array.isArray(items) || items.length === 0) return null;

  const details: any[] = [];
  const timelineTabs: any[] = [];
  // The related column keeps the tab order (objectstack#35897: an object's
  // declared `relatedLists` may place attachments or approvals among its lists;
  // undeclared, the tabs already run lists, then attachments, then approvals).
  const related: any[] = [];
  const fieldTabs: RecordPageFieldTab[] = [];
  const longTextTabs: RecordPageLongTextTab[] = [];
  let timelineAt: number | undefined;
  for (const rawItem of items) {
    const item = asNode(rawItem);
    if (!item) return null;
    if (item.visibleWhen !== undefined && item.visibleWhen !== null) return null;
    const column = recordPageColumnOfTab(item.value);
    if (!column) return null;
    const children = nodeList(item.children);
    if (column === 'longText') {
      longTextTabs.push({ id: item.value, field: longTextTabFieldOf(item.value)!, label: item.label, children });
      continue;
    }
    if (column === 'details') details.push(...children);
    else if (column === 'timeline') {
      timelineAt ??= related.length;
      timelineTabs.push(...children);
    } else if (column === 'fields') {
      fieldTabs.push({
        id: item.value,
        label: item.label,
        ...(typeof item.icon === 'string' && item.icon ? { icon: item.icon } : {}),
        groups: fieldGroupsIn(children),
        tables: relatedListIdsIn(children),
        children,
      });
    } else related.push(...children);
  }

  const before = components.slice(0, tabIndex);
  return {
    header: before.filter((node) => !isStripNode(node)),
    strip: before.filter(isStripNode),
    details,
    timeline: [...components.slice(tabIndex + 1), ...timelineTabs],
    related,
    fieldTabs,
    longTextTabs,
    ...(timelineAt !== undefined && timelineAt < related.length ? { timelineAt } : {}),
  };
}

/**
 * The field groups the `record:details` nodes among `nodes` draw, in order:
 * each section's `group` (the reference form) or `name` (a resolved section).
 */
export function fieldGroupsIn(nodes: any[]): string[] {
  const out: string[] = [];
  for (const raw of nodes) {
    const node = asNode(raw);
    if (node?.type !== 'record:details') continue;
    const props = { ...node, ...(asNode(node.properties) ?? {}) };
    for (const section of nodeList(props.sections)) {
      const s = asNode(section);
      const key = typeof s?.group === 'string' ? s.group : typeof s?.name === 'string' ? s.name : undefined;
      if (key !== undefined && !out.includes(key)) out.push(key);
    }
  }
  return out;
}

/**
 * The field tab (`fields:<key>`, objectstack#37802) whose groups hold the
 * field `fieldName`, or `null` when the field is drawn in the overview or not
 * at all. Read against the object's `fieldGroups` the way `record:details`
 * resolves a group's members (`deriveFieldGroupDetailEntries`), so a cited
 * section (`?section=`) inside a field tab opens that tab first. A long-text
 * field drawn as its own tab (`field:<name>`, objectstack#40473) answers that
 * tab: neither the overview nor a field tab draws it then.
 */
export function fieldTabIdOfField(
  columns: Pick<Partial<DefaultPageColumns>, 'fieldTabs' | 'longTextTabs'> | null | undefined,
  def: ObjectDefLike | undefined,
  fieldName: string,
): string | null {
  const longTextTab = columns?.longTextTabs?.find((tab) => tab.field === fieldName);
  if (longTextTab) return longTextTab.id;
  const tabs = columns?.fieldTabs ?? [];
  if (tabs.length === 0) return null;
  const groupOfField = new Map<string, string>();
  for (const entry of deriveFieldGroupDetailEntries(def) ?? []) {
    if (typeof entry.key !== 'string') continue;
    for (const field of entry.section.fields as Array<{ name: string }>) groupOfField.set(field.name, entry.key);
  }
  const group = groupOfField.get(fieldName);
  if (group === undefined) return null;
  return tabs.find((tab) => tab.groups.includes(group))?.id ?? null;
}

/**
 * The field group whose label titles a field tab (objectstack#37802): the
 * first group the tab draws. A tab led by its fields answers the first
 * section's group; a tab led by a table (objectstack#41075) answers the group
 * of the object's `fieldTabs` entry that places it, read off `def` (no page
 * node names its placing group). `undefined` when neither is known: the tab's
 * own label stands as written.
 */
export function fieldTabTitleGroup(tab: RecordPageFieldTab, def: ObjectDefLike | undefined): string | undefined {
  const lead = asNode(tab.children[0]);
  if (lead?.type !== 'record:related_list') return tab.groups[0];
  const leadId = relatedListIdsIn([lead])[0];
  const key = tab.id.slice(RECORD_PAGE_FIELD_TAB_PREFIX.length);
  const entry = (Array.isArray(def?.fieldTabs) ? def!.fieldTabs : []).find((e) => e?.key === key);
  const groups = Array.isArray(def?.fieldGroups) ? def!.fieldGroups : [];
  for (const name of Array.isArray(entry?.groups) ? (entry!.groups as unknown[]) : []) {
    const placed = (groups.find((g) => g?.key === name) as { relatedList?: unknown } | undefined)?.relatedList;
    if (typeof placed !== 'string' || leadId === undefined) continue;
    const dot = leadId.indexOf('.');
    if (relatedListEntryNames(placed, { childObject: leadId.slice(0, dot), referenceField: leadId.slice(dot + 1) })) {
      return name as string;
    }
  }
  return undefined;
}

/**
 * The relationship ids (`object.field`) of the body tables a synthesized
 * record page draws (objectstack#27055, Target 8): every `record:related_list`
 * among the Details tab's children, and since objectstack#41075 among a field
 * tab's (`fields:<key>`): a table its placing group moved there is still the
 * record's body, entered with the record. Read off the page itself, so the
 * host and the laid-out page agree with what `buildDefaultTabs` placed.
 */
export function bodyTableIdsOf(page: unknown): Set<string> {
  const ids = new Set<string>();
  const regions = nodeList(asNode(page)?.regions);
  for (const region of regions) {
    for (const component of nodeList(asNode(region)?.components)) {
      const tabs = asNode(component);
      if (tabs?.type !== 'page:tabs') continue;
      for (const item of nodeList(asNode(tabs.properties)?.items)) {
        const value = asNode(item)?.value;
        if (value !== 'details' && recordPageColumnOfTab(value) !== 'fields') continue;
        for (const id of relatedListIdsIn(nodeList(asNode(item)?.children))) ids.add(id);
      }
    }
  }
  return ids;
}

/** The relationship ids of the `record:related_list` nodes among `nodes`. */
export function relatedListIdsIn(nodes: any[]): string[] {
  const out: string[] = [];
  for (const raw of nodes) {
    const node = asNode(raw);
    if (node?.type !== 'record:related_list') continue;
    const props = { ...node, ...(asNode(node.properties) ?? {}) };
    if (typeof props.objectName === 'string' && typeof props.relationshipField === 'string') {
      out.push(`${props.objectName}.${props.relationshipField}`);
    }
  }
  return out;
}
