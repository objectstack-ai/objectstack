// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AppNavCanvas — form-canvas-style editor for an App's top-level
 * navigation tree. Each nav entry becomes a 32 px card with a drag handle,
 * an inline-rename label, a kind chip and a remove control that is always
 * drawn; the metadata record it targets is the card's `title`, so the row
 * fits the Studio's 240 px rail (objectui#12519). Drag-drop reorders within
 * the root list.
 *
 * Each level is listed in the order the running menu draws it (objectstack#26979):
 * by `order`, ties in authored order (`inMenuOrder`). A drop therefore has to
 * move the entry in that order, which `order` can override: see `moveItem`.
 *
 * Kind and target are read from the spec's discriminated union — `type`
 * plus that branch's own target key — never inferred from off-spec keys
 * (objectui#3275).
 *
 * Nested children are rendered indented; cross-level moves and
 * adding child items are still handled by AppNavInspector (the
 * canvas keeps DnD focused on the root list to avoid surprising
 * cross-tree reorders).
 *
 * A nav item's `label` is `I18nLabel`: a plain string or an inline locale
 * map. The card shows it resolved in the designer locale through the spec's
 * `resolveI18nLabel`, and an inline rename of a map edits the designer
 * locale's entry only, never the whole map (objectui#11128). Both halves
 * live in `./navItemLabel.ts`, which the Studio's nav-item inspector imports
 * too, so the two editors of one label cannot disagree (objectui#11148).
 *
 * An entry with NO label shows the text it inherits (objectui#11196): the
 * runtime's rule, asked of the console's own target resolver, so the card
 * names the entry as the console's sidebar does. The inline rename shows that
 * text as the input's PLACEHOLDER, never as its value: an untouched entry
 * stays label-less, and only typing writes an author label.
 *
 * Selection IDs match AppNavInspector:
 *   { kind: 'nav', id: `${rootKey}[${i}]` }
 *   { kind: 'nav', id: `${rootKey}[${i}].children[${j}]` }
 */

import * as React from 'react';
import { GripVertical, Plus, Trash2 } from 'lucide-react';
import type { I18nLabel } from '@objectstack/spec/ui';
import { Badge, cn } from '@object-ui/components';
import type { NavTargetLabelResolver } from '@object-ui/layout';
import { useNavTargetLabel } from '../../../hooks/useNavTargetLabel.js';
import { appendArray, spliceArray } from '../inspectors/_shared.js';
import { t, tFormat, useMetadataLocale } from '../i18n.js';
import { navEntryAdded } from './navEntryAsAdded.js';
import { navEntryLabelText, navItemLabelText, renamedLabel } from './navItemLabel.js';

const DND_MIME = 'text/x-objectui-nav';

interface RawNav {
  id?: string;
  type?: string;
  label?: I18nLabel;
  objectName?: string;
  pageName?: string;
  dashboardName?: string;
  reportName?: string;
  url?: string;
  componentRef?: string;
  book?: string;
  doc?: string;
  actionDef?: { actionName?: string };
  /** The spec's sort weight within a level (lower = first); read through `inMenuOrder` only. */
  order?: number;
  children?: RawNav[];
  [k: string]: unknown;
}

/**
 * The nav item's kind IS its `type` discriminator (objectui#3275).
 *
 * This used to infer one from `it.object` / `it.dashboard` / a
 * `path ?? href ?? route ?? url` chain and fall back to `'item'`. Since
 * every branch of `AppSchema.navigation` is `.strict()`, none of those
 * keys can appear on a saveable draft — so the inference only ever fired
 * for metadata the spec rejects, and a spec-VALID app had every entry
 * badged the meaningless `item`. Reading `type` is both simpler and the
 * only reading that can be right.
 */
function navKind(it: RawNav): string {
  return typeof it.type === 'string' && it.type ? it.type : 'untyped';
}

/**
 * The host's name for an entry's kind, drawn on its badge in place of the raw
 * `type` (Studio passes the name its navigation list shows). `null` — no host
 * name — keeps the raw kind.
 */
const NavKindLabelContext = React.createContext<((item: RawNav) => string) | null>(null);

/**
 * Per-kind color tone — keeps nav kinds scannable at a glance and
 * mirrors the field-type category tinting used elsewhere in Studio.
 * Class strings are written out in full so Tailwind's JIT emits them.
 */
interface KindTone {
  badge: string;
}

const KIND_TONE: Record<string, KindTone> = {
  object: {
    badge: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300',
  },
  page: {
    badge: 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-300',
  },
  dashboard: {
    badge: 'border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-300',
  },
  report: {
    badge: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  },
  url: {
    badge: 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-300',
  },
  group: {
    badge: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300',
  },
  action: {
    badge: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300',
  },
  component: {
    badge: 'border-cyan-200 bg-cyan-50 text-cyan-700 dark:border-cyan-900 dark:bg-cyan-950/40 dark:text-cyan-300',
  },
  /**
   * A documentation entry (objectui#11197). Without its own tone a spec-valid
   * `doc` entry fell to `untyped`'s amber — the "AppSchema will reject this"
   * warning — below.
   */
  doc: {
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  separator: {
    badge: 'border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400',
  },
  /**
   * No `type` at all. Amber, not a neutral zinc: an untyped entry is not a
   * benign "generic item", it is a draft `AppSchema` will reject for a
   * missing discriminator, and the badge should read that way.
   */
  untyped: {
    badge: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  },
};

/**
 * A nested entry's indent, 16 px a level (objectui#12519: classes, not an
 * inline style). The spec nests one level under a `group`; deeper trees take
 * the last step.
 */
const DEPTH_INDENT = ['', 'ps-4', 'ps-8'] as const;

function kindTone(kind: string): KindTone {
  return KIND_TONE[kind] ?? KIND_TONE.untyped;
}

/**
 * The text a card shows for its entry, in the designer `locale`.
 *
 * `label` only — `title` / `name` / `path` are not nav-item keys. The label is
 * `I18nLabel`, so a locale map resolves through the spec's own resolver
 * (`navItemLabelText`, shared with the Studio's nav-item inspector), never a
 * `typeof === 'string'` test that reads a map as no label (objectui#11128).
 * An ABSENT label shows the inherited text (`navEntryLabelText`, the runtime's
 * rule — objectui#11196). The positional `engine.appNav.item` row is left for
 * what that rule cannot name: a separator, a label that is present but
 * resolves to nothing, and an entry with no target and no `id`.
 *
 * objectui#11862 — and for an entry with no label that names no target yet
 * (*Add nav item* not bound, or an unbind): the rule's last rung would name it
 * by the `nav_item_N` id this canvas minted, so the card reads the positional
 * wording instead, as the Studio's nav rail does. "Names no target" is the
 * save's own rule ({@link namesNoTarget}). Display only: the id is minted as
 * before and no label is written.
 */
function navLabel(it: RawNav, i: number, locale: string, targetLabel: NavTargetLabelResolver): string {
  if (it.label === undefined && namesNoTarget(it)) return tFormat('engine.appNav.item', locale, { n: i + 1 });
  const l = navEntryLabelText(it, locale, targetLabel).trim();
  if (l) return l;
  return tFormat('engine.appNav.item', locale, { n: i + 1 });
}

/**
 * Where each target-bearing branch of the spec's `NavigationItemSchema` names
 * its target: the branch's own key, or keys in the order they are read.
 * `group` and `separator` declare none — they open nothing, so neither is
 * ever unbound. One table, two readers: what a card shows (`navTarget`) and
 * what a save leaves out (`navPayloadOf`), so the two cannot disagree about
 * which key is the target.
 */
const NAV_TARGET_READS = new Map<string, ReadonlyArray<(it: RawNav) => unknown>>([
  ['object', [(it) => it.objectName]],
  ['page', [(it) => it.pageName]],
  ['dashboard', [(it) => it.dashboardName]],
  ['report', [(it) => it.reportName]],
  ['url', [(it) => it.url]],
  ['component', [(it) => it.componentRef]],
  ['action', [(it) => it.actionDef?.actionName]],
  // The page it opens, else the book (objectui#11197).
  ['doc', [(it) => it.doc, (it) => it.book]],
]);

/**
 * The metadata record this entry names, read from the key its own branch
 * declares. Replaces a `path ?? href ?? route ?? url` chain in which only
 * `url` was ever a real key — and only on `type: 'url'`.
 */
function navTarget(it: RawNav): string | undefined {
  const reads = typeof it.type === 'string' ? NAV_TARGET_READS.get(it.type) : undefined;
  for (const read of reads ?? []) {
    const v = read(it);
    if (typeof v === 'string' && v) return v;
  }
  return undefined;
}

/**
 * The target-bearing branches whose target key the spec makes optional, with
 * a meaning for its absence: a `report` entry with no `reportName` opens the
 * app's report index (objectstack#27525). Such an entry names a target, so a
 * save sends it.
 */
const NAV_TARGET_OPTIONAL: ReadonlySet<string> = new Set(['report']);

/**
 * Whether a save leaves this entry out (objectui#11776): it has no `type` (the
 * placeholder an unbind leaves behind), or its `type` is a target-bearing
 * branch and none of that branch's target keys holds a string — the entry the
 * spec refuses for want of a target ("navigation.N.objectName — expected
 * string, received undefined"). A key that holds a string is a target the
 * spec takes, so the save sends it and the server judges it. A branch in
 * {@link NAV_TARGET_OPTIONAL} is never left out for want of its key.
 */
function namesNoTarget(it: RawNav): boolean {
  if (typeof it.type !== 'string') return true;
  if (NAV_TARGET_OPTIONAL.has(it.type)) return false;
  const reads = NAV_TARGET_READS.get(it.type);
  return !!reads && !reads.some((read) => typeof read(it) === 'string');
}

/**
 * The navigation a save sends (objectui#11776): the editor's entries, in their
 * order, less every entry that names no target for its `type`, at every depth.
 * A `group` is kept whatever its children are.
 *
 * *Add nav item* births an entry before its target is picked, and the editor
 * keeps showing it so that it can be bound where it was added; only what is
 * sent leaves it out. An entry that is kept, and a `children` list that loses
 * nothing, is returned as the same object, so a caller can tell by reference
 * whether anything was left out.
 *
 * Exported for the Studio nav save (`StudioDesignSurface`'s `doNavSave`) and
 * its pins: it lives here so that it reads the card's own target table. It is
 * a pure function, not a component, and it never reaches the package entry
 * (`index.ts` re-exports a named list, and `package.json` exports only `.`).
 */
// eslint-disable-next-line react-refresh/only-export-components -- see above
export function navPayloadOf(entries: readonly unknown[]): Array<Record<string, unknown>> {
  const sent: Array<Record<string, unknown>> = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const it = entry as RawNav;
    if (namesNoTarget(it)) continue;
    const kids = it.children;
    if (!Array.isArray(kids)) {
      sent.push(it);
      continue;
    }
    const children = navPayloadOf(kids);
    const kept = children.length === kids.length && children.every((c, i) => c === kids[i]);
    sent.push(kept ? it : { ...it, children });
  }
  return sent;
}

/**
 * Whether the editor shows this entry as incomplete: a save leaves it out for
 * want of a target ({@link navPayloadOf}). The rail and the canvas mark it by
 * this one test, so the mark and the save cannot disagree.
 */
// eslint-disable-next-line react-refresh/only-export-components -- a pure predicate beside navPayloadOf
export function isIncompleteNavEntry(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
  return namesNoTarget(entry as RawNav);
}

/**
 * An entry a nav save left out for want of a target, and where the editor
 * holds it: the `id` of the entry whose `children` list holds it (`null` at
 * the top level) and its index in that list.
 *
 * The app document cannot carry such an entry (the spec's navigation item
 * refuses a target-bearing `type` with no target, and the draft door judges
 * the schema), so the editor keeps it in this browser instead and puts it
 * back in its place when the app is read again ({@link withHeldNavEntries}).
 * It stays there, marked incomplete, until a target is picked (the save then
 * sends it) or it is removed.
 */
export interface HeldNavEntry {
  parent: string | null;
  index: number;
  entry: Record<string, unknown>;
}

/**
 * Every entry of `entries` a save leaves out, at every depth, with its place
 * ({@link HeldNavEntry}). An entry with no `id` cannot be placed again and is
 * not held; nor is anything inside an entry that is itself held (it is held
 * whole, `children` and all).
 */
// eslint-disable-next-line react-refresh/only-export-components -- a pure function beside navPayloadOf
export function heldNavEntriesOf(entries: readonly unknown[], parent: string | null = null): HeldNavEntry[] {
  const held: HeldNavEntry[] = [];
  entries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const it = entry as RawNav;
    const id = typeof it.id === 'string' && it.id ? it.id : null;
    if (namesNoTarget(it)) {
      if (id) held.push({ parent, index, entry: it as Record<string, unknown> });
      return;
    }
    if (id && Array.isArray(it.children)) held.push(...heldNavEntriesOf(it.children, id));
  });
  return held;
}

/**
 * `entries` with each held entry put back in its place: into the list of the
 * entry whose `id` is its `parent`, at its index (clamped to the list's end),
 * in index order, so a list the server still holds as it was sent comes back
 * exactly as the editor held it. A held entry whose `id` the list already
 * holds (it was bound elsewhere and saved), or whose parent is gone, is not
 * put back. Nothing put back ⇒ `entries` itself is returned.
 */
// eslint-disable-next-line react-refresh/only-export-components -- a pure function beside navPayloadOf
export function withHeldNavEntries(entries: readonly unknown[], held: readonly HeldNavEntry[]): unknown[] {
  if (held.length === 0) return entries as unknown[];
  const ids = new Set<string>();
  const collect = (list: readonly unknown[]) => {
    for (const n of list) {
      if (!n || typeof n !== 'object' || Array.isArray(n)) continue;
      const it = n as RawNav;
      if (typeof it.id === 'string') ids.add(it.id);
      if (Array.isArray(it.children)) collect(it.children);
    }
  };
  collect(entries);
  const pending = held.filter((h) => typeof h.entry.id === 'string' && !ids.has(h.entry.id as string));
  if (pending.length === 0) return entries as unknown[];
  const place = (list: readonly unknown[], parent: string | null): readonly unknown[] => {
    let out: unknown[] | null = null;
    list.forEach((n, i) => {
      if (!n || typeof n !== 'object' || Array.isArray(n)) return;
      const it = n as RawNav;
      if (typeof it.id !== 'string' || !Array.isArray(it.children)) return;
      const kids = place(it.children, it.id);
      if (kids === it.children) return;
      out ??= [...list];
      out[i] = { ...it, children: kids };
    });
    const mine = pending.filter((h) => h.parent === parent).sort((a, b) => a.index - b.index);
    if (mine.length === 0) return out ?? list;
    const placed = out ?? [...list];
    for (const h of mine) placed.splice(Math.min(Math.max(h.index, 0), placed.length), 0, h.entry);
    return placed;
  };
  return place(entries, null) as unknown[];
}

/** The browser-storage key prefix of {@link heldNavKey}. */
const HELD_NAV_PREFIX = 'studio-held-nav';

/**
 * Where this browser keeps the held entries of one app's navigation: scoped by
 * the active organization, the package the nav save writes to and the app.
 * The signed-out and owner-change sweeps of `@object-ui/auth` drop every key
 * but a short allowlist, so another user of this browser never reads them.
 */
// eslint-disable-next-line react-refresh/only-export-components -- a pure function beside navPayloadOf
export function heldNavKey(organization: string | null, packageId: string, appName: string): string {
  return `${HELD_NAV_PREFIX}:${organization ?? '-'}:${packageId}:${appName}`;
}

function heldNavStore(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * The held entries stored at `key`, or none: an absent, unreadable or
 * malformed value reads as none, so the editor shows the app as the server
 * holds it.
 */
// eslint-disable-next-line react-refresh/only-export-components -- a pure function beside navPayloadOf
export function readHeldNav(key: string): HeldNavEntry[] {
  try {
    const raw = heldNavStore()?.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (h): h is HeldNavEntry =>
        !!h &&
        typeof h === 'object' &&
        (h.parent === null || typeof h.parent === 'string') &&
        Number.isInteger(h.index) &&
        !!h.entry &&
        typeof h.entry === 'object' &&
        !Array.isArray(h.entry) &&
        typeof h.entry.id === 'string',
    );
  } catch {
    return [];
  }
}

/** Store `held` at `key`; none removes the key. Storage that refuses is left as it is. */
// eslint-disable-next-line react-refresh/only-export-components -- a pure function beside navPayloadOf
export function writeHeldNav(key: string, held: readonly HeldNavEntry[]): void {
  try {
    const store = heldNavStore();
    if (!store) return;
    if (held.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(held));
  } catch {
    /* quota / private browsing: the entry stays on screen until a reload */
  }
}

/**
 * A level's entries in the order the running menu draws them, each with its
 * index in the authored array (objectstack#26979). The Studio's one reader of
 * that order: this canvas and the Interfaces rail (`NavTree`) both list a
 * level through it.
 *
 * The rule it states is the menu's, `byNavOrder` in `@object-ui/layout`
 * (`navOrder.ts`), which every sidebar level and the mobile tab bar sort by:
 * `order` ascending, an absent `order` as `0`, ties in authored order
 * (`Array.prototype.sort` is stable). Stated here, not imported: that module
 * is internal to its package, and publishing it would widen
 * `@object-ui/layout`'s entry point. What holds the two rules together is a
 * test that renders `NavigationRenderer` beside the rail and this canvas over
 * the same entries: the `StudioDesignSurface.railNavOrder-26979` block of
 * `StudioDesignSurface.railLabels.test.tsx`. ⛔ No third copy: sort a Studio
 * nav level through this.
 *
 * Exported for `NavTree`, as `navPayloadOf` is for the nav save: a pure
 * function, not a component, that never reaches the package entry.
 */
// eslint-disable-next-line react-refresh/only-export-components -- see above
export function inMenuOrder<T extends { order?: number }>(list: readonly T[]): Array<readonly [T, number]> {
  return list.map((it, i) => [it, i] as const).sort(([a], [b]) => (a.order ?? 0) - (b.order ?? 0));
}

export interface AppNavCanvasProps {
  draft: Record<string, unknown>;
  rootKey: string;
  onPatch?: (patch: Record<string, unknown>) => void;
  selection: { kind: string; id: string } | null;
  onSelectionChange?: (sel: { kind: string; id: string; label?: string } | null) => void;
  /**
   * objectstack#27464 — the label of the entry whose rename is typed but not
   * yet committed (the input differs from the authored label), or `null`. A
   * rename commits on blur or Enter, so a reload or a tab close before either
   * drops it; a host reports it as an edit held unsent. Optional: a host with
   * no departure guard leaves it out.
   */
  onRenamePendingChange?: (label: string | null) => void;
  /**
   * The name each entry's kind badge shows, in place of the raw `type`; an
   * empty answer keeps the raw kind. Omitted, every badge shows the raw kind.
   */
  kindLabel?: (item: { type?: string; viewName?: unknown }) => string;
}

export function AppNavCanvas({
  draft,
  rootKey,
  onPatch,
  selection,
  onSelectionChange,
  onRenamePendingChange,
  kindLabel,
}: AppNavCanvasProps) {
  const locale = useMetadataLocale();
  const targetLabel = useNavTargetLabel();
  const items: RawNav[] = React.useMemo(() => {
    const v = (draft as any)[rootKey];
    return Array.isArray(v) ? (v as RawNav[]) : [];
  }, [draft, rootKey]);

  // The root level as the menu lists it, each entry with its array index:
  // selection ids, renames and removals address the authored array.
  const shown = React.useMemo(() => inMenuOrder(items), [items]);

  const selectedId = selection && selection.kind === 'nav' ? selection.id : null;
  /** The ARRAY index of the entry being dragged. */
  const [dragIndex, setDragIndex] = React.useState<number | null>(null);

  const setItems = React.useCallback(
    (next: RawNav[]) => {
      if (!onPatch) return;
      onPatch({ [rootKey]: next });
    },
    [onPatch, rootKey],
  );

  const addItem = React.useCallback(() => {
    if (!onPatch) return;
    // Spec invariants from birth (#2245): a snake_case `id` and a `type`
    // (object is the 80% case per the app-composition guide) — never the
    // old `{label, path:''}` placeholder that failed save validation. The
    // item completes once the inspector's object picker fills `objectName`,
    // or once the inspector changes its type and picks that type's target
    // (the Studio's nav editor offers every type the spec declares,
    // objectui#11790).
    //
    // Born with NO `label` (objectui#11196). An absent label inherits, so the
    // card shows the entry's `id` until a target is bound and then that
    // target's current label, as the console draws it. It used to be born
    // with a localized "New item" label: a placeholder STORED as the author's
    // label, which a present label renders verbatim, so an entry bound to an
    // object kept saying "New item" wherever the pickers did not recognise the
    // sentinel. A producer does not write a placeholder as a label.
    const taken = new Set(items.map((it) => (typeof it.id === 'string' ? it.id : '')).filter(Boolean));
    let navId = `nav_item_${items.length + 1}`;
    for (let n = items.length + 2; taken.has(navId); n++) navId = `nav_item_${n}`;
    const newItem: RawNav = navEntryAdded({ id: navId, type: 'object' });
    const next = appendArray(items, newItem);
    setItems(next);
    onSelectionChange?.({
      kind: 'nav',
      id: `${rootKey}[${next.length - 1}]`,
      label: navLabel(newItem, next.length - 1, locale, targetLabel),
    });
  }, [onPatch, items, setItems, rootKey, onSelectionChange, locale, targetLabel]);

  const removeItem = React.useCallback(
    (index: number) => {
      if (!onPatch) return;
      const next = spliceArray(items, index, null);
      setItems(next);
      if (selectedId === `${rootKey}[${index}]`) onSelectionChange?.(null);
    },
    [onPatch, items, setItems, rootKey, selectedId, onSelectionChange],
  );

  const renameItem = React.useCallback(
    (index: number, nextLabel: string) => {
      if (!onPatch) return;
      const cur = items[index] ?? {};
      const updated = { ...cur, label: renamedLabel(cur.label, nextLabel, locale) };
      const next = spliceArray(items, index, updated);
      setItems(next);
      if (selectedId === `${rootKey}[${index}]`) {
        onSelectionChange?.({ kind: 'nav', id: `${rootKey}[${index}]`, label: nextLabel });
      }
    },
    [onPatch, items, setItems, rootKey, selectedId, onSelectionChange, locale],
  );

  /**
   * Drop the entry at array index `from` before the entry SHOWN at position
   * `before` (`items.length` = at the end), as the menu will then draw it
   * (objectstack#26979).
   *
   * Reordering the array alone does nothing visible once `order` is set,
   * since the menu sorts by it. So the drop writes the array in the new
   * shown order, and writes the moved entry's `order` only when its current
   * weight no longer falls between its new neighbours': then it takes its
   * neighbour's weight, and the stable sort keeps it on the array side it was
   * dropped on. At most one `order` write per drop, and none for an app whose
   * entries carry no `order`.
   */
  const moveItem = React.useCallback(
    (from: number, before: number) => {
      if (!onPatch) return;
      const seq = shown.map(([, i]) => i);
      const at = seq.indexOf(from);
      if (at < 0) return;
      let to = before;
      if (at < before) to = before - 1;
      if (to === at) return;
      seq.splice(at, 1);
      seq.splice(to, 0, from);
      const next = seq.map((i) => items[i]);
      const moved = next[to];
      const prev = to > 0 ? (next[to - 1].order ?? 0) : -Infinity;
      const after = to < next.length - 1 ? (next[to + 1].order ?? 0) : Infinity;
      const own = moved.order ?? 0;
      if (own < prev || own > after) next[to] = { ...moved, order: to > 0 ? prev : after };
      setItems(next);
      onSelectionChange?.({
        kind: 'nav',
        id: `${rootKey}[${to}]`,
        label: navLabel(next[to] ?? {}, to, locale, targetLabel),
      });
    },
    [onPatch, items, shown, setItems, rootKey, onSelectionChange, locale, targetLabel],
  );

  return (
    <NavKindLabelContext.Provider value={kindLabel ?? null}>
    <div className="rounded-md border bg-card/40">
      {/* objectui#12519 — in the Studio's 240 px rail the add button takes a
          line of its own rather than folding its words. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b px-3 py-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium uppercase tracking-wide text-muted-foreground">
            {t('engine.appNav.heading', locale)}
          </span>
          <Badge variant="outline" className="text-[10px]">
            {items.length} {items.length === 1 ? t('engine.appNav.itemOne', locale) : t('engine.appNav.itemOther', locale)}
          </Badge>
        </div>
        {onPatch && (
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-dashed px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted/30 hover:text-foreground"
            onClick={addItem}
          >
            <Plus className="h-3 w-3" /> {t('engine.appNav.addItem', locale)}
          </button>
        )}
      </div>
      <div
        className="space-y-1.5 p-2"
        onDragOver={(e) => {
          if (!onPatch) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(e) => {
          if (!onPatch) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          if (dragIndex == null) return;
          moveItem(dragIndex, shown.length);
          setDragIndex(null);
        }}
      >
        {items.length === 0 ? (
          <div className="rounded border border-dashed px-3 py-4 text-center text-[11px] text-muted-foreground">
            {onPatch
              ? t('engine.appNav.empty', locale)
              : t('engine.appNav.emptyReadonly', locale)}
          </div>
        ) : (
          shown.map(([it, i], at) => (
            <NavCardTree
              key={i}
              item={it}
              index={i}
              depth={0}
              path={`${rootKey}[${i}]`}
              locale={locale}
              targetLabel={targetLabel}
              selectedId={selectedId}
              canEdit={!!onPatch}
              onClick={(p, lbl) => onSelectionChange?.({ kind: 'nav', id: p, label: lbl })}
              onRename={(lbl) => renameItem(i, lbl)}
              onRenamePendingChange={onRenamePendingChange}
              onRemove={() => removeItem(i)}
              onDragStart={() => setDragIndex(i)}
              onDragEnd={() => setDragIndex(null)}
              onDropBefore={() => {
                if (dragIndex == null) return;
                moveItem(dragIndex, at);
                setDragIndex(null);
              }}
            />
          ))
        )}
      </div>
    </div>
    </NavKindLabelContext.Provider>
  );
}

function NavCardTree({
  item,
  index,
  depth,
  path,
  locale,
  targetLabel,
  selectedId,
  canEdit,
  onClick,
  onRename,
  onRenamePendingChange,
  onRemove,
  onDragStart,
  onDragEnd,
  onDropBefore,
}: {
  item: RawNav;
  index: number;
  depth: number;
  path: string;
  locale: string;
  targetLabel: NavTargetLabelResolver;
  selectedId: string | null;
  canEdit: boolean;
  onClick: (path: string, label: string) => void;
  onRename: (label: string) => void;
  onRenamePendingChange?: (label: string | null) => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropBefore: () => void;
}) {
  return (
    <>
      <NavCard
        item={item}
        index={index}
        depth={depth}
        path={path}
        locale={locale}
        targetLabel={targetLabel}
        isSelected={selectedId === path}
        canEdit={canEdit && depth === 0}
        onClick={() => onClick(path, navLabel(item, index, locale, targetLabel))}
        onRename={onRename}
        onRenamePendingChange={onRenamePendingChange}
        onRemove={onRemove}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDropBefore={onDropBefore}
      />
      {Array.isArray(item.children) &&
        inMenuOrder(item.children).map(([c, j]) => {
          const childPath = `${path}.children[${j}]`;
          return (
            <NavCardTree
              key={j}
              item={c}
              index={j}
              depth={depth + 1}
              path={childPath}
              locale={locale}
              targetLabel={targetLabel}
              selectedId={selectedId}
              canEdit={canEdit}
              onClick={onClick}
              onRename={() => undefined}
              onRemove={() => undefined}
              onDragStart={() => undefined}
              onDragEnd={() => undefined}
              onDropBefore={() => undefined}
            />
          );
        })}
    </>
  );
}

function NavCard({
  item,
  index,
  depth,
  path,
  locale,
  targetLabel,
  isSelected,
  canEdit,
  onClick,
  onRename,
  onRenamePendingChange,
  onRemove,
  onDragStart,
  onDragEnd,
  onDropBefore,
}: {
  item: RawNav;
  index: number;
  depth: number;
  path: string;
  locale: string;
  targetLabel: NavTargetLabelResolver;
  isSelected: boolean;
  canEdit: boolean;
  onClick: () => void;
  onRename: (label: string) => void;
  onRenamePendingChange?: (label: string | null) => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDropBefore: () => void;
}) {
  const kind = navKind(item);
  const tone = kindTone(kind);
  const hostKindLabel = React.useContext(NavKindLabelContext);
  const kindText = hostKindLabel?.(item) || kind;
  const target = navTarget(item);
  const label = navLabel(item, index, locale, targetLabel);
  // The rename edits the AUTHORED label: `''` for an entry that has none, whose
  // inherited text (the card's `label`) is the input's placeholder instead.
  const authored = navItemLabelText(item.label, locale).trim();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(authored);
  const [dropPos, setDropPos] = React.useState<'before' | null>(null);

  React.useEffect(() => {
    if (!editing) setDraft(authored);
  }, [authored, editing]);

  // objectstack#27464 — a typed rename that blur or Enter has not committed
  // yet is reported, keyed on the label string (AGENTS.md #10). Only a card
  // that has reported takes it back, so the other cards' mounts never clear it.
  const pendingRename = editing && draft.trim() !== '' && draft.trim() !== authored ? label : null;
  const reportRef = React.useRef(onRenamePendingChange);
  React.useLayoutEffect(() => {
    reportRef.current = onRenamePendingChange;
  });
  const reportedRef = React.useRef(false);
  React.useEffect(() => {
    if (pendingRename === null && !reportedRef.current) return;
    reportedRef.current = pendingRename !== null;
    reportRef.current?.(pendingRename);
  }, [pendingRename]);
  React.useEffect(
    () => () => {
      if (reportedRef.current) reportRef.current?.(null);
    },
    [],
  );

  return (
    <div className={cn('relative', DEPTH_INDENT[Math.min(depth, DEPTH_INDENT.length - 1)])}>
      {dropPos === 'before' && (
        <div className="pointer-events-none absolute inset-x-0 -top-0.5 h-0.5 rounded bg-primary" />
      )}
      <button
        type="button"
        draggable={canEdit && !editing}
        onDragStart={(e) => {
          if (!canEdit) return;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(DND_MIME, path);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onDragOver={(e) => {
          if (!canEdit) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDropPos('before');
        }}
        onDragLeave={() => setDropPos(null)}
        onDrop={(e) => {
          if (!canEdit) return;
          if (!e.dataTransfer.types.includes(DND_MIME)) return;
          e.preventDefault();
          e.stopPropagation();
          setDropPos(null);
          onDropBefore();
        }}
        onClick={onClick}
        aria-pressed={isSelected}
        // objectui#12519 — the api name lives here, not in the row: the row
        // keeps the handle, the label, the kind chip and the trash, which fit
        // the Studio's 240 px rail.
        title={target ? `${label} · ${target}` : label}
        className={`group flex h-8 w-full items-center gap-1.5 rounded-md border bg-card px-1.5 text-start text-xs transition-colors hover:border-primary/40 ${
          isSelected ? 'border-primary ring-1 ring-primary' : 'border-border'
        } ${canEdit && !editing ? 'cursor-grab active:cursor-grabbing' : ''}`}
      >
        {canEdit ? (
          <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground/50 group-hover:text-muted-foreground" />
        ) : (
          <span className="w-4 shrink-0" />
        )}
        {editing ? (
          <input
            autoFocus
            value={draft}
            placeholder={label}
            onChange={(e) => setDraft(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => {
              setEditing(false);
              const v = draft.trim();
              if (v && v !== authored) onRename(v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                (e.target as HTMLInputElement).blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setDraft(authored);
                setEditing(false);
              }
            }}
            className="flex-1 min-w-0 rounded border border-input bg-background px-1.5 py-0.5 text-xs outline-none focus:border-primary"
          />
        ) : (
          <span
            className="flex-1 min-w-0 truncate font-medium"
            onDoubleClick={(e) => {
              // A separator declares no `label` (the spec's separator member is
              // `type` / `id` / `order`), so it has none to rename: a label
              // written here is refused at save (objectui#11790, which lets the
              // Studio's nav editor make separators).
              if (!canEdit || kind === 'separator') return;
              e.stopPropagation();
              setEditing(true);
            }}
          >
            {label}
          </span>
        )}
        <Badge variant="outline" className={cn('h-5 shrink-0 px-1.5 py-0 text-[10px] font-medium', tone.badge)}>
          {kindText}
        </Badge>
        {/* An entry with no target yet: kept in the editor, left out of the
            save (`isIncompleteNavEntry`). */}
        {isIncompleteNavEntry(item) && (
          <Badge
            variant="outline"
            title={t('engine.appNav.incompleteHint', locale)}
            className="h-5 shrink-0 border-amber-300 px-1.5 py-0 text-[10px] font-medium text-amber-700 dark:border-amber-700 dark:text-amber-400"
          >
            {t('engine.appNav.incomplete', locale)}
          </Badge>
        )}
        {/* objectui#11776 — always in the tab order (it was mounted only while
            a mouse hovered the card, so no keyboard path could reach it).
            objectui#12519 — and always drawn: a fixed 24 px at reduced
            opacity, full on the card's hover, the card's keyboard focus or
            its own, so showing it never moves the label. */}
        {canEdit && !editing && (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onRemove();
              }
            }}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-50 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            aria-label={t('engine.appNav.removeItem', locale)}
          >
            <Trash2 className="h-3 w-3" />
          </span>
        )}
      </button>
    </div>
  );
}
