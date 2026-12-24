// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — where the names of a metadata item stand in its document
 * and in a `translation` item, for the editors that write a name typed in
 * another language as that language's translation.
 *
 * A name's address below the item's own translation node is its
 * {@link TextPath}: `['label']`, `['widgets', 'open_total', 'title']`. The
 * addresses are the ones `translateMetadataDocument`
 * (`@objectstack/spec/system`) reads: a part of the item (a dashboard's card, a
 * dataset's measure) is found by its own key, never by its position.
 *
 * ⛔ A type is listed only when the server reads its names from the
 * customization package's translations ahead of the shipped ones (ADR-0146
 * D2); a translation written for any other type would not be served.
 *
 * @module
 */

/** Whether `value` is a plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The address of one name below the item's translation node. */
export type TextPath = readonly string[];

/** A list of parts of an item: the key each is found by, and its names. */
interface TextParts {
  readonly list: string;
  readonly key: string;
  readonly texts: readonly string[];
}

const OWN_TEXTS = ['label', 'description'] as const;

const TYPES = {
  dashboard: { group: 'dashboards', parts: [{ list: 'widgets', key: 'id', texts: ['title', 'description'] }] },
  report: { group: 'reports', parts: [{ list: 'blocks', key: 'name', texts: ['label', 'description'] }] },
  page: { group: 'pages', parts: [] },
  dataset: {
    group: 'datasets',
    parts: [
      { list: 'dimensions', key: 'name', texts: ['label', 'description'] },
      { list: 'measures', key: 'name', texts: ['label', 'description'] },
    ],
  },
  // Addressed under its object: `objects.<object>._views.<key>`.
  view: { group: 'objects', parts: [] },
} as const satisfies Record<string, { group: string; parts: readonly TextParts[] }>;

/** The types whose names have a translation the server reads from the customization package. */
export type TextItemType = keyof typeof TYPES;

/** Whether `type` is one whose names {@link mapItemTexts} reads. */
export function isTextItemType(type: string): type is TextItemType {
  return Object.prototype.hasOwnProperty.call(TYPES, type);
}

/** A {@link TextPath} as one string, for a map keyed by it. */
export function textKey(path: TextPath): string {
  return JSON.stringify(path);
}

/**
 * Where the item's names are translated in a `translation` item, or `null`
 * when the document does not say (a view that names no object).
 */
export function translationNodePath(type: TextItemType, name: string, doc: Record<string, unknown>): TextPath | null {
  if (type !== 'view') return [TYPES[type].group, name];
  if (typeof doc.object !== 'string' || !doc.object) return null;
  const prefix = `${doc.object}.`;
  return ['objects', doc.object, '_views', name.startsWith(prefix) ? name.slice(prefix.length) : name];
}

/** `node` with `key` set, removed for `undefined`, or itself when nothing changes. */
function withKey(node: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  if (node[key] === value) return node;
  if (value !== undefined) return { ...node, [key]: value };
  const { [key]: _was, ...rest } = node;
  return rest;
}

/** The parts of `type`'s documents that carry names, each list with the key its members are found by. */
export function textPartsOf(type: TextItemType): readonly TextParts[] {
  return TYPES[type].parts;
}

/**
 * `doc` with `text` asked for every name in it: the value it answers replaces
 * the one there, `undefined` removes it. `doc` itself when none changes.
 */
export function mapItemTexts(
  type: TextItemType,
  doc: Record<string, unknown>,
  text: (path: TextPath, value: unknown) => unknown,
): Record<string, unknown> {
  let next = doc;
  for (const key of OWN_TEXTS) next = withKey(next, key, text([key], doc[key]));
  for (const { list, key, texts } of textPartsOf(type)) {
    const members = doc[list];
    if (!Array.isArray(members)) continue;
    const seen = new Set<string>();
    let changed = false;
    const rebuilt = members.map((member: unknown) => {
      const id = isRecord(member) ? member[key] : undefined;
      // A key held twice names the first of the two, as the server reads it.
      if (!isRecord(member) || typeof id !== 'string' || !id || seen.has(id)) return member;
      seen.add(id);
      let part = member;
      for (const slot of texts) part = withKey(part, slot, text([list, id, slot], member[slot]));
      if (part !== member) changed = true;
      return part;
    });
    if (changed) next = { ...next, [list]: rebuilt };
  }
  return next;
}

/** `node` with the text at `path` set, or dropped with the records it leaves empty for `null`. */
function withTextAt(node: Record<string, unknown>, path: TextPath, text: string | null): Record<string, unknown> {
  const [key, ...rest] = path;
  if (key === undefined) return node;
  if (rest.length === 0) return withKey(node, key, text ?? undefined);
  const below = withTextAt(isRecord(node[key]) ? (node[key] as Record<string, unknown>) : {}, rest, text);
  if (below === node[key]) return node;
  return withKey(node, key, Object.keys(below).length > 0 ? below : undefined);
}

/**
 * `stored` (a translation item's body) with `edits` applied below `node`, its
 * other texts kept, or `null` when they change nothing. `null` for an edit
 * drops that text.
 */
export function withTextEdits(
  stored: Record<string, unknown>,
  node: TextPath,
  edits: Iterable<readonly [TextPath, string | null]>,
): Record<string, unknown> | null {
  let next = stored;
  for (const [path, text] of edits) next = withTextAt(next, [...node, ...path], text);
  return JSON.stringify(next) === JSON.stringify(stored) ? null : next;
}
