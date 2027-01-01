// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AppNavInspector — scoped editor for the selected app navigation item.
 *
 * Apps accept nav under several keys (nav / navigation / tabs / items
 * / menu). The preview emits selection id as a dotted path
 * `<rootKey>[i]` for top-level items, `<rootKey>[i].children[j]` for
 * nested. This inspector walks the same path to read/write.
 *
 * Target editing is contract-first (#2245): a `type` selector plus
 * per-type typed-target pickers replacing the old off-spec `path` /
 * `kind` free-text fields the runtime never read. `object` items expose
 * the four landing modes matching resolveHref precedence (default /
 * named view / record deep-link / filters slice on `/data`, ADR-0055);
 * the mode is derived from field presence — never persisted — and every
 * edit clears the other modes' fields plus all legacy keys, so touching
 * a legacy item migrates it to spec shape. A mode whose field is still
 * empty is not in the draft, so the inspector holds it (`heldMode`) until
 * the field has a value. A live href preview renders
 * the REAL runtime landing via resolveHref, making "declared =
 * enforced" visible while editing.
 *
 * The item's name (objectui#11196). `label` is optional in the spec: an item
 * with none shows, at render time, the CURRENT label of what it opens. The
 * inspector's title and its Label field read the label through the shared
 * `navItemLabel` module, with the console's own target resolver, so a
 * label-less item is named here as the console's sidebar names it. The Label
 * field shows the AUTHORED label as its value and the inherited text as its
 * PLACEHOLDER, never as a stored value: typing writes an author label (a
 * locale map keeps every other language), and emptying the field restores
 * inheritance by removing the key — never by writing `''`. `title` / `name`
 * are not nav-item keys and are not read as the label.
 *
 * The describing fields an entry is offered (objectui#11847) are the ones its
 * spec member declares, answered by `navEntryOffersField`, the rule the
 * Studio's nav inspector reads too. A separator declares neither a `label` nor
 * an `icon`, so it is offered neither field: a value typed there used to write
 * a key the save refused (`unrecognized_keys`).
 *
 * The entry's search keywords (objectstack#39147): the words a person may type
 * in the console's search to find the entry (`keywords`, objectstack#39052),
 * offered wherever `navEntryOffersField` offers them, so never on a separator.
 * Each edit is judged by the spec's own `keywords` declaration before it is
 * written: a list the schema refuses is not written, and the schema's message
 * says why. An empty list removes the key, never writes `[]`.
 *
 * Groups (objectstack#43573). A type switched to Group writes the `children`
 * list the spec's group member requires: the items the entry holds, else an
 * empty list. Leaving Group never drops the items it holds: they move out, to
 * just after the entry. Once the app has a group, every entry is offered the
 * Group field, which moves it to the end of the group picked, or out to the
 * top level (`relocated`).
 */

import * as React from 'react';
import { resolveViewId } from '@object-ui/core';
import { resolveHref } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { ObjectNavItemSchema, type I18nLabel } from '@objectstack/spec/ui';
import { Label } from '@object-ui/components';
import type { MetadataInspectorProps } from '../inspector-registry.js';
import { t } from '../i18n.js';
import { useMetadataClient } from '../useMetadata.js';
import { useNavTargetLabel } from '../../../hooks/useNavTargetLabel.js';
import { inMenuOrder } from '../previews/AppNavCanvas.js';
import {
  clearedLabel,
  inheritedNavEntryText,
  navEntryLabelText,
  navItemLabelText,
  renamedLabel,
} from '../previews/navItemLabel.js';
import {
  InspectorShell,
  InspectorReorderButtons,
  InspectorTextField,
  InspectorSelectField,
  InspectorRemoveButton,
  InspectorEmptyState,
  spliceArray,
  moveArray,
} from './_shared.js';
import { InspectorComboField } from './InspectorComboField.js';
import { FiltersEditor } from './NavFiltersEditor.js';
import { FlowStringListField } from './FlowStringListField.js';
import { IconPickerWidget } from '../widgets.js';
import {
  NAV_ITEM_TYPES,
  NAV_TYPE_TARGETS,
  OBJECT_TARGET_MODES,
  OBJECT_MODE_FIELDS,
  type NavItemType,
  type ObjectTargetMode,
  inferNavItemType,
  deriveObjectTargetMode,
  clearedTargetPatch,
  ensureNavId,
  isNavEntryType,
  isStaticPageOption,
  navEntryOffersField,
} from './nav-target.js';

interface NavItem {
  id?: string;
  /** The spec's `I18nLabel`: a plain string or an inline locale map. Optional — absent ⇒ inherited. */
  label?: I18nLabel;
  icon?: string;
  children?: NavItem[];
  [k: string]: unknown;
}

type Hop = { key: string; index: number };

/** Parse "nav[0].children[2]" → [{key:'nav', index:0}, {key:'children', index:2}]. */
function parsePath(id: string): Hop[] | null {
  const segs = id.split('.');
  const hops: Hop[] = [];
  for (const s of segs) {
    const m = /^([a-zA-Z_]\w*)\[(\d+)\]$/.exec(s);
    if (!m) return null;
    hops.push({ key: m[1], index: Number(m[2]) });
  }
  return hops.length > 0 ? hops : null;
}

function readAt(draft: Record<string, unknown>, hops: Hop[]): { parent: NavItem[]; node: NavItem | null; index: number } {
  let arr = (draft as any)[hops[0].key] as NavItem[] | undefined;
  if (!Array.isArray(arr)) return { parent: [], node: null, index: -1 };
  let node = arr[hops[0].index] ?? null;
  for (let h = 1; h < hops.length; h++) {
    if (!node) return { parent: arr, node: null, index: hops[h].index };
    arr = (node as any)[hops[h].key] as NavItem[] | undefined;
    if (!Array.isArray(arr)) return { parent: [], node: null, index: -1 };
    node = arr[hops[h].index] ?? null;
  }
  return { parent: arr, node, index: hops[hops.length - 1].index };
}

function writeAt(draft: Record<string, unknown>, hops: Hop[], replacement: NavItem | null): Record<string, unknown> {
  // Walk down cloning, then splice at the leaf.
  const rootKey = hops[0].key;
  const root = Array.isArray((draft as any)[rootKey]) ? [...(draft as any)[rootKey] as NavItem[]] : [];
  if (hops.length === 1) {
    return { [rootKey]: spliceArray(root, hops[0].index, replacement) };
  }
  // Walk + clone.
  let arr: NavItem[] = root;
  const stack: Array<{ arr: NavItem[]; index: number; node: NavItem }> = [];
  for (let h = 0; h < hops.length - 1; h++) {
    const node = { ...(arr[hops[h].index] ?? {}) } as NavItem;
    stack.push({ arr, index: hops[h].index, node });
    const nextKey = hops[h + 1].key;
    const childArr = Array.isArray((node as any)[nextKey]) ? [...(node as any)[nextKey] as NavItem[]] : [];
    (node as any)[nextKey] = childArr;
    arr[hops[h].index] = node;
    arr = childArr;
  }
  // Splice at leaf:
  const leafSpliced = spliceArray(arr, hops[hops.length - 1].index, replacement);
  // Re-attach.
  stack[stack.length - 1].node[hops[hops.length - 1].key as keyof NavItem] = leafSpliced as any;
  return { [rootKey]: root };
}

/**
 * Replace the sibling array of the leaf hop with `nextSiblings`.
 * Mirrors `writeAt`'s clone-down strategy but operates on the
 * containing array rather than a single index.
 */
function writeSiblings(draft: Record<string, unknown>, hops: Hop[], nextSiblings: NavItem[]): Record<string, unknown> {
  const rootKey = hops[0].key;
  if (hops.length === 1) {
    return { [rootKey]: nextSiblings };
  }
  const root = Array.isArray((draft as any)[rootKey]) ? [...(draft as any)[rootKey] as NavItem[]] : [];
  let arr: NavItem[] = root;
  for (let h = 0; h < hops.length - 2; h++) {
    const node = { ...(arr[hops[h].index] ?? {}) } as NavItem;
    const nextKey = hops[h + 1].key;
    const childArr = Array.isArray((node as any)[nextKey]) ? [...(node as any)[nextKey] as NavItem[]] : [];
    (node as any)[nextKey] = childArr;
    arr[hops[h].index] = node;
    arr = childArr;
  }
  const parentHop = hops[hops.length - 2];
  const leafKey = hops[hops.length - 1].key;
  const parentCopy = { ...(arr[parentHop.index] ?? {}) } as NavItem;
  (parentCopy as any)[leafKey] = nextSiblings;
  arr[parentHop.index] = parentCopy;
  return { [rootKey]: root };
}

type NavPlace = { path: string; node: NavItem };

/** Every group under `path`, in the menu's order, less the entry at `skip` and what it holds. */
function navGroupsAt(items: NavItem[], path: string, skip: string): NavPlace[] {
  return inMenuOrder(items as Array<NavItem & { order?: number }>).flatMap(([node, i]): NavPlace[] => {
    const at = `${path}[${i}]`;
    if (at === skip) return [];
    const inside = Array.isArray(node.children) ? navGroupsAt(node.children, `${at}.children`, skip) : [];
    return node.type === 'group' ? [{ path: at, node }, ...inside] : inside;
  });
}

const shownWeight = (item: NavItem): number => (item.order as number | undefined) ?? 0;

/**
 * `root` with the entry at `index` of `parent` taken out and `entry` put at the
 * end of what `group` holds (of `root` for `null`), and the new path of `entry`
 * from the root. Its `order` is written only when it would list the entry
 * before another of its new level.
 */
function relocated(
  root: NavItem[],
  rootKey: string,
  { parent, index }: { parent: NavItem[]; index: number },
  group: NavItem | null,
  entry: NavItem,
): { root: NavItem[]; path: string } {
  let path = '';
  const placedLast = (list: NavItem[], at: string): NavItem[] => {
    path = `${at}[${list.length}]`;
    const last = Math.max(...list.map(shownWeight));
    return [...list, shownWeight(entry) < last ? { ...entry, order: last } : entry];
  };
  const walk = (list: NavItem[], at: string, holder: NavItem | null): NavItem[] => {
    const kept = list.filter((_, i) => list !== parent || i !== index);
    const next = kept.map((item, i) => {
      const kids = Array.isArray(item.children) ? item.children : item === group ? [] : null;
      return kids ? { ...item, children: walk(kids, `${at}[${i}].children`, item) } : item;
    });
    return holder === group ? placedLast(next, at) : next;
  };
  return { root: walk(root, rootKey, null), path };
}

type MetadataOptionRow = { name?: string; label?: string; type?: string };

/** Fetch a metadata type's items as combobox options (name → label (name)). */
function useMetadataOptions(
  type: string | undefined,
  rowFilter?: (row: MetadataOptionRow) => boolean,
): { options: Array<{ value: string; label: string }>; loading: boolean } {
  const client = useMetadataClient();
  const [state, setState] = React.useState<{ options: Array<{ value: string; label: string }>; loading: boolean }>({
    options: [],
    loading: !!type,
  });
  React.useEffect(() => {
    if (!type) {
      setState({ options: [], loading: false });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    client
      .list<MetadataOptionRow>(type)
      .then((rows) => {
        if (cancelled) return;
        const options = (Array.isArray(rows) ? rows : [])
          .filter((r) => r && typeof r.name === 'string' && r.name)
          .filter((r) => (rowFilter ? rowFilter(r) : true))
          .map((r) => ({
            value: String(r.name),
            label: typeof r.label === 'string' && r.label && r.label !== r.name ? `${r.label} (${r.name})` : String(r.name),
          }));
        setState({ options, loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ options: [], loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [client, type, rowFilter]);
  return state;
}

/** One identity for an object with no list view of its own. */
const NO_VIEWS: ReadonlyArray<{ value: string; label: string }> = [];

/**
 * objectstack#46635 — the views an object declares in its own `listViews`. They
 * are no `view` items, so the list of those never names them, while a menu
 * entry opens one by its key (`resolveViewId`). Read from the object's served
 * document; an object that cannot be read offers none, and a name can be typed.
 */
function useObjectListViewOptions(objectName: string | undefined): ReadonlyArray<{ value: string; label: string }> {
  const client = useMetadataClient();
  const [read, setRead] = React.useState<{ of: string; options: ReadonlyArray<{ value: string; label: string }> } | null>(null);
  React.useEffect(() => {
    if (!objectName) return undefined;
    let cancelled = false;
    void (async () => {
      let views: unknown;
      try {
        views = (await client.get<{ listViews?: unknown }>('object', objectName))?.listViews;
      } catch {
        return;
      }
      if (cancelled || !views || typeof views !== 'object') return;
      const options = Object.entries(views as Record<string, { label?: unknown } | null>).map(([key, view]) => ({
        value: key,
        label: typeof view?.label === 'string' && view.label && view.label !== key ? `${view.label} (${key})` : key,
      }));
      setRead({ of: objectName, options });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, objectName]);
  return read && read.of === objectName ? read.options : NO_VIEWS;
}

/**
 * Why the spec refuses `keywords` as an entry's search keywords, or `null` when
 * it takes them (objectstack#39147). Judged by the spec's own declaration, the
 * shared nav-item base member every entry but a separator spreads, so the
 * editor's limits and messages are the save's, never a restated copy. Read at
 * call time: the member is a lazy schema.
 */
export function navKeywordsRefusal(keywords: readonly string[]): string | null {
  const parsed = ObjectNavItemSchema.shape.keywords.safeParse(keywords);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? parsed.error.message);
}

/** Preview template context that keeps template vars VISIBLE in the href. */
const PREVIEW_CTX = {
  currentUserId: '{current_user_id}',
  currentOrgId: '{current_org_id}',
  entryData: () => '{data}',
};

/** The variables `PREVIEW_CTX` keeps, as `resolveHref` percent-encodes them. */
const ENCODED_PREVIEW_VAR = /%7B(current_user_id|current_org_id|data)%7D/g;

/**
 * The address with its template variables as the author wrote them. A `url`
 * entry's address is the author's own text, never encoded by `resolveHref`, so
 * whatever is percent-encoded there stays.
 */
function previewAddress(item: NavigationItem, basePath: string): string {
  const { href } = resolveHref(item, basePath, PREVIEW_CTX);
  return item.type === 'url' ? href : href.replace(ENCODED_PREVIEW_VAR, '{$1}');
}

export function AppNavInspector({ selection, draft, name, onPatch, onClearSelection, onSelectionChange, locale, readOnly }: MetadataInspectorProps) {
  const hops = parsePath(selection.id);
  const { node, parent, index } = hops ? readAt(draft, hops) : { node: null, parent: [] as NavItem[], index: -1 };

  const navType = node ? inferNavItemType(node) : null;
  const writtenMode: ObjectTargetMode = node ? deriveObjectTargetMode(node) : 'default';
  const objectName = String(node?.objectName ?? node?.object ?? '');

  // objectstack#43575 — the landing the author chose whose field is still
  // empty. It holds for this entry on this object only, and only while the
  // draft names no landing of its own; anything else ends it.
  const [heldMode, setHeldMode] = React.useState<
    { mode: ObjectTargetMode; path: string; id: unknown; objectName: string } | null
  >(null);
  const holding =
    heldMode !== null &&
    navType === 'object' &&
    writtenMode === 'default' &&
    heldMode.path === selection.id &&
    heldMode.id === node?.id &&
    heldMode.objectName === objectName;
  if (heldMode && !holding) setHeldMode(null);
  const objectMode = holding ? heldMode.mode : writtenMode;

  // Hooks run unconditionally (before the not-found early return) to keep
  // the Rules of Hooks satisfied; `undefined` type disables the fetch.
  const objectOptions = useMetadataOptions(navType === 'object' ? 'object' : undefined);
  const targetMeta = navType && navType !== 'object' ? NAV_TYPE_TARGETS[navType].metaType : undefined;
  const targetOptions = useMetadataOptions(targetMeta, targetMeta === 'page' ? isStaticPageOption : undefined);
  const viewOptionsRaw = useMetadataOptions(navType === 'object' && objectMode === 'view' ? 'view' : undefined);
  const ownViewOptions = useObjectListViewOptions(navType === 'object' && objectMode === 'view' ? objectName : undefined);
  // The console's own resolver for what a label-less item inherits.
  const targetLabel = useNavTargetLabel();
  const iconFieldId = React.useId();
  // The keywords the spec refused, kept per entry so another entry's field
  // never shows this one's message (objectstack#39147).
  const [keywordsRefusal, setKeywordsRefusal] = React.useState<{ id: string; message: string } | null>(null);
  // Views are named `<object>.<key>` (MetadataProvider) — scope the picker
  // to the bound object instead of offering the whole workspace's views.
  const viewOptions = React.useMemo(() => {
    if (!objectName) return viewOptionsRaw.options;
    const items = viewOptionsRaw.options.filter((o) => o.value.startsWith(`${objectName}.`) || !o.value.includes('.'));
    const named = items.map((o) => o.value);
    // A view both reads name is offered once, by its item.
    return [...items, ...ownViewOptions.filter((o) => resolveViewId(o.value, named, objectName) === undefined)];
  }, [viewOptionsRaw.options, ownViewOptions, objectName]);

  if (!hops || !node) {
    return (
      <InspectorShell kindLabel={t('engine.inspector.appNav.kind', locale)} title={selection.label ?? selection.id} onClose={onClearSelection} closeLabel={t('engine.inspector.appNav.close', locale)}>
        <InspectorEmptyState message={selection.id} />
      </InspectorShell>
    );
  }

  // Authored label, else the inherited text; the positional id only for an
  // item the runtime's rule cannot name either.
  const labelOf = navEntryLabelText(node, locale, targetLabel).trim() || selection.id;

  // The spec member the entry IS decides which describing fields it is
  // offered (objectui#11847), not `navType`: that is the six-type picker's
  // reading and answers `null` for a separator, whose member declares no
  // `label` and no `icon` — a value typed there is refused at save.
  const entryType = isNavEntryType(node.type) ? node.type : null;

  /**
   * Every write enforces the spec invariants: snake_case `id`, an explicit
   * `type`, and the caller-provided field clears — editing a legacy item
   * IS its migration to spec shape. `omit` names keys the write REMOVES.
   *
   * A key an update clears to `undefined` (the `clearedTargetPatch` keys, a
   * legacy `object` / `href`) is REMOVED too, never kept with an `undefined`
   * value: the editor's live spec check judges this buffer, and a strict
   * schema refuses a present key whatever its value, while the save's JSON
   * drops it — so a kept key is a banner on a body that saves clean.
   */
  const written = (updates: Record<string, unknown>, omit: ReadonlyArray<string> = []): NavItem => {
    const nextType = (updates.type ?? node.type ?? navType ?? undefined) as string | undefined;
    const next: Record<string, unknown> = {
      ...node,
      id: ensureNavId(node, parent),
      ...(nextType ? { type: nextType } : {}),
      ...updates,
    };
    for (const key of omit) delete next[key];
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    return next as NavItem;
  };
  const patch = (updates: Record<string, unknown>, omit: ReadonlyArray<string> = []) =>
    onPatch(writeAt(draft, hops, written(updates, omit)));

  /**
   * The Label field's edit. Typing writes an author label (`renamedLabel`: a
   * locale map changes only the designer locale's entry). Emptying the field
   * restores inheritance: `clearedLabel` answers what is left, and when that is
   * nothing the `label` key is REMOVED, never written as `''`.
   */
  const commitLabel = (value: string) => {
    const next = value === '' ? clearedLabel(node.label, locale) : renamedLabel(node.label, value, locale);
    if (next === undefined) patch({}, ['label']);
    else patch({ label: next });
  };

  /**
   * The Keywords field's edit (objectstack#39147). An empty list removes the
   * key, never writes `[]`; a list the spec refuses is not written, and its
   * message stays beside the field until an edit the spec takes. A list equal
   * to the stored one writes nothing. The list field trims each row and drops
   * blank ones before this runs, so the spec's untrimmed-word refusal never
   * shows in this editor.
   */
  const commitKeywords = (list: string[] | undefined) => {
    const refusal = list ? navKeywordsRefusal(list) : null;
    if (refusal) {
      setKeywordsRefusal({ id: selection.id, message: refusal });
      return;
    }
    setKeywordsRefusal(null);
    if (JSON.stringify(list ?? []) === JSON.stringify(Array.isArray(node.keywords) ? node.keywords : [])) return;
    if (list) patch({ keywords: list });
    else patch({}, ['keywords']);
  };

  const switchType = (nextType: NavItemType) => {
    const targetKey = NAV_TYPE_TARGETS[nextType].targetKey;
    const keep = nextType === 'object' ? OBJECT_MODE_FIELDS.default : targetKey ? [targetKey] : [];
    const updates = { type: nextType, ...clearedTargetPatch(keep) };
    const held = Array.isArray(node.children) ? node.children : [];
    if (nextType === 'group') {
      patch({ ...updates, children: held });
      return;
    }
    // objectstack#43573 — the items of an entry that holds any move out to just
    // after it, in the order they were listed: on the entry's own weight, the
    // array order places them.
    const entry = written(updates, ['children']);
    const out = inMenuOrder(held as Array<NavItem & { order?: number }>).map(([child]) => {
      const { order: _order, ...rest } = child;
      return (entry.order === undefined ? rest : { ...rest, order: entry.order }) as NavItem;
    });
    onPatch(writeSiblings(draft, hops, [...parent.slice(0, index), entry, ...out, ...parent.slice(index + 1)]));
  };

  // objectstack#43573 — where the entry can sit: the top level, and each group
  // but itself and those inside it. The entry that holds it now is always one.
  const rootKey = hops[0].key;
  const root = (draft as Record<string, unknown>)[rootKey] as NavItem[];
  const selfPath = hops.map((h) => `${h.key}[${h.index}]`).join('.');
  const holderPath = hops.slice(0, -1).map((h) => `${h.key}[${h.index}]`).join('.');
  const places = navGroupsAt(root, rootKey, selfPath);
  if (holderPath && !places.some((p) => p.path === holderPath)) {
    const holder = readAt(draft, hops.slice(0, -1)).node;
    if (holder) places.unshift({ path: holderPath, node: holder });
  }
  const moveToGroup = (to: string) => {
    if (to === (holderPath || rootKey)) return;
    const group = places.find((p) => p.path === to)?.node ?? null;
    const next = relocated(root, rootKey, { parent, index }, group, written({}));
    onPatch({ [rootKey]: next.root });
    onSelectionChange?.({ kind: 'nav', id: next.path, label: labelOf });
  };

  const holdMode = (mode: ObjectTargetMode) =>
    setHeldMode({ mode, path: selection.id, id: ensureNavId(node, parent), objectName });

  const switchObjectMode = (mode: ObjectTargetMode) => {
    if (mode === 'view' || mode === 'record') holdMode(mode);
    else setHeldMode(null);
    const cleared = clearedTargetPatch(OBJECT_MODE_FIELDS[mode]);
    if (mode === 'filters') patch({ ...cleared, objectName, filters: (node.filters as Record<string, string>) ?? {} });
    else patch({ ...cleared, objectName });
  };

  const remove = () => {
    onPatch(writeAt(draft, hops, null));
    onClearSelection();
  };

  const move = (to: number) => {
    const next = moveArray(parent, index, to);
    onPatch(writeSiblings(draft, hops, next));
    const prefix = hops.slice(0, -1).map((h) => `${h.key}[${h.index}]`).join('.');
    const leafKey = hops[hops.length - 1].key;
    const newId = prefix ? `${prefix}.${leafKey}[${to}]` : `${leafKey}[${to}]`;
    if (holding) setHeldMode({ ...heldMode, path: newId });
    onSelectionChange?.({ kind: 'nav', id: newId, label: labelOf });
  };

  // Live landing preview — the REAL runtime URL for the current config
  // (resolveHref is the single source of truth), template vars kept
  // visible. `#` reads as "no target yet".
  const previewHref = navType && navType !== 'group'
    ? previewAddress({ ...(node as Record<string, unknown>), type: navType } as unknown as NavigationItem, `/apps/${name || 'app'}`)
    : null;

  const target = NAV_TYPE_TARGETS[navType ?? 'group'];

  return (
    <InspectorShell
      kindLabel={t('engine.inspector.appNav.kind', locale)}
      title={labelOf}
      onClose={onClearSelection}
      closeLabel={t('engine.inspector.appNav.close', locale)}
      headerActions={
        <InspectorReorderButtons
          index={index}
          total={parent.length}
          onMove={move}
          upLabel={t('engine.inspector.reorder.up', locale)}
          downLabel={t('engine.inspector.reorder.down', locale)}
          disabled={readOnly}
        />
      }
      footer={<InspectorRemoveButton label={t('engine.inspector.appNav.remove', locale)} onClick={remove} disabled={readOnly} />}
    >
      {navEntryOffersField(entryType, 'label') ? (
        <InspectorTextField
          label={t('engine.inspector.appNav.label', locale)}
          value={navItemLabelText(node.label, locale)}
          placeholder={inheritedNavEntryText(node, targetLabel)}
          onCommit={commitLabel}
          disabled={readOnly}
        />
      ) : (
        <p className="text-[11px] text-muted-foreground">{t('engine.inspector.appNav.separatorHint', locale)}</p>
      )}
      {navEntryOffersField(entryType, 'icon') && (
        // objectui#12531 — the entry's icon is picked from the catalog the
        // console ships, with the picker the Studio's nav inspector mounts.
        // Clearing writes `''`, as the text field this replaced did.
        <div className="space-y-1">
          <Label htmlFor={iconFieldId} className="text-xs text-muted-foreground">{t('engine.inspector.appNav.icon', locale)}</Label>
          <IconPickerWidget
            id={iconFieldId}
            schema={{ type: 'string' }}
            value={String(node.icon ?? '')}
            onChange={(v) => patch({ icon: typeof v === 'string' ? v : '' })}
            readOnly={readOnly}
          />
        </div>
      )}
      {navEntryOffersField(entryType, 'keywords') && (
        <div className="space-y-1" data-testid="nav-keywords">
          <FlowStringListField
            // A fresh field per entry: its rows are that entry's, so a refused
            // draft never carries over to the next entry selected.
            key={selection.id}
            label={t('engine.inspector.appNav.keywords', locale)}
            value={node.keywords}
            onCommit={commitKeywords}
            disabled={readOnly}
            addLabel={t('engine.inspector.appNav.keywordsAdd', locale)}
            itemLabel={t('engine.inspector.appNav.keywordsItem', locale)}
            removeLabel={t('engine.inspector.appNav.keywordsRemove', locale)}
            emptyLabel={t('engine.inspector.appNav.keywordsEmpty', locale)}
          />
          {keywordsRefusal?.id === selection.id ? (
            <p role="alert" className="text-[11px] text-destructive" data-testid="nav-keywords-refusal">
              {keywordsRefusal.message}
            </p>
          ) : (
            <p className="text-[11px] text-muted-foreground">{t('engine.inspector.appNav.keywordsHint', locale)}</p>
          )}
        </div>
      )}

      <InspectorSelectField
        label={t('engine.inspector.appNav.typeField', locale)}
        value={navType ?? ''}
        options={NAV_ITEM_TYPES.map((v) => ({ value: v, label: t(`engine.inspector.appNav.type.${v}`, locale) }))}
        onCommit={(v) => switchType(v as NavItemType)}
        disabled={readOnly}
      />
      {navType === 'group' && (
        <p className="text-2xs text-muted-foreground">{t('engine.inspector.appNav.groupHint', locale)}</p>
      )}
      {places.length > 0 && (
        <InspectorSelectField
          label={t('engine.inspector.appNav.type.group', locale)}
          value={holderPath || rootKey}
          options={[
            { value: rootKey, label: t('engine.position.grants.none', locale) },
            ...places.map((p) => ({ value: p.path, label: navEntryLabelText(p.node, locale, targetLabel).trim() || p.path })),
          ]}
          onCommit={moveToGroup}
          disabled={readOnly}
        />
      )}

      {navType === 'object' && (
        <>
          <InspectorComboField
            label={t('engine.inspector.appNav.object', locale)}
            value={objectName}
            options={objectOptions.options}
            loading={objectOptions.loading}
            onCommit={(v) => patch({ objectName: v, object: undefined })}
            disabled={readOnly}
            mono
          />
          <InspectorSelectField
            label={t('engine.inspector.appNav.targetMode', locale)}
            value={objectMode}
            options={OBJECT_TARGET_MODES.map((m) => ({ value: m, label: t(`engine.inspector.appNav.mode.${m}`, locale) }))}
            onCommit={(v) => switchObjectMode(v as ObjectTargetMode)}
            disabled={readOnly || !objectName}
          />
          {objectMode === 'view' && (
            <InspectorComboField
              label={t('engine.inspector.appNav.view', locale)}
              value={String(node.viewName ?? '')}
              options={viewOptions}
              loading={viewOptionsRaw.loading}
              onCommit={(v) => patch({ viewName: v })}
              disabled={readOnly}
              mono
            />
          )}
          {objectMode === 'record' && (
            <>
              <InspectorTextField
                label={t('engine.inspector.appNav.recordId', locale)}
                value={String(node.recordId ?? '')}
                onCommit={(v) => {
                  if (v) return patch({ recordId: v });
                  // Emptied to be typed again: the field stays.
                  holdMode('record');
                  patch({}, ['recordId']);
                }}
                disabled={readOnly}
                mono
              />
              <p className="text-[11px] text-muted-foreground">{t('engine.inspector.appNav.recordIdHint', locale)}</p>
              <InspectorSelectField
                label={t('engine.inspector.appNav.recordMode', locale)}
                value={String(node.recordMode ?? 'view')}
                options={[
                  { value: 'view', label: t('engine.inspector.appNav.recordModeView', locale) },
                  { value: 'edit', label: t('engine.inspector.appNav.recordModeEdit', locale) },
                ]}
                onCommit={(v) => patch({ recordMode: v })}
                // The key means nothing until the entry names a record.
                disabled={readOnly || !node.recordId}
              />
            </>
          )}
          {objectMode === 'filters' && (
            <FiltersEditor
              objectName={objectName}
              filters={(node.filters as Record<string, string>) ?? {}}
              onCommit={(next) => patch({ filters: next })}
              disabled={readOnly}
              locale={locale}
            />
          )}
        </>
      )}

      {navType && navType !== 'object' && navType !== 'group' && target.targetKey && (
        target.metaType ? (
          <InspectorComboField
            label={t(`engine.inspector.appNav.type.${navType}`, locale)}
            value={String((node as Record<string, unknown>)[target.targetKey] ?? '')}
            options={targetOptions.options}
            loading={targetOptions.loading}
            // objectstack#27525 — a `report` item's empty pick is the report
            // index: the `reportName` key is REMOVED, as the Studio inspector
            // does, never written as `''`.
            emptyLabel={navType === 'report' ? t('engine.inspector.appNav.reportIndex', locale) : undefined}
            onCommit={(v) =>
              v === '' && navType === 'report'
                ? patch({}, [target.targetKey as string])
                : patch({ [target.targetKey as string]: v })
            }
            disabled={readOnly}
            mono
          />
        ) : (
          <>
            <InspectorTextField
              label={t('engine.inspector.appNav.url', locale)}
              value={String(node.url ?? node.href ?? '')}
              onCommit={(v) => patch({ url: v, href: undefined })}
              disabled={readOnly}
              mono
            />
            <InspectorSelectField
              label={t('engine.inspector.appNav.urlTarget', locale)}
              value={String(node.target ?? '_self')}
              options={[
                { value: '_self', label: t('engine.inspector.appNav.urlTargetSelf', locale) },
                { value: '_blank', label: t('engine.inspector.appNav.urlTargetBlank', locale) },
              ]}
              onCommit={(v) => patch({ target: v })}
              disabled={readOnly}
            />
          </>
        )
      )}

      {/* objectstack#27525 — a `report` item with no `reportName` is the
          app's report index, not an unbound item. */}
      {navType === 'report' && !node.reportName && (
        <p className="text-[11px] text-muted-foreground" data-testid="nav-report-index-hint">
          <span className="font-medium">{t('engine.inspector.appNav.reportIndex', locale)}</span>
          {' · '}
          {t('engine.inspector.appNav.reportIndexHint', locale)}
        </p>
      )}

      {previewHref && (
        <div className="rounded border bg-muted/30 px-2 py-1.5" data-testid="nav-target-preview">
          <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {t('engine.inspector.appNav.preview', locale)}
          </div>
          <div className="break-all font-mono text-[11px]">{previewHref}</div>
        </div>
      )}
    </InspectorShell>
  );
}
