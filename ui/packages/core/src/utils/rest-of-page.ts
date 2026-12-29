/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the other `record:details` blocks of a page draw, for the section
 * `{ group: '*' }` (objectstack#45872).
 *
 * `'*'` draws the fields no other section draws. A document page has several
 * blocks (its head fields, the list of its lines, the rest of its fields), so
 * the sections of every block count, not only those of the block `'*'` is
 * written in. A block cannot see its neighbours, and one in a closed tab is not
 * mounted, so the answer is read off the page's METADATA, once, where the page
 * is laid out: {@link withRestOfPage} hands each `'*'` what the other blocks
 * name, and the renderer of the block reads it from the section it draws.
 */

import { isSectionGroupsRemainder } from '@objectstack/spec/browser-safe';
import { nodeSlotValues, nodeSlotsFor } from '@object-ui/types';
import { columnIdentity } from './column-identity.js';
import { isPlainObject } from './is-plain-object.js';
import { isElementDataSourceConfig } from '../data-scope/element-data-source.js';

/** An earlier block that holds `'*'`: it draws the rest unless the page hides it from the reader. */
export interface EarlierRest {
  /** Every `visibleWhen` in front of the block: its own, its containers' and its tabs'. */
  conditions: readonly unknown[];
  /** The block's `requiredPermissions`: a reader without them sees no field of it. */
  requiredPermissions: readonly string[];
}

/** What a `{ group: '*' }` section leaves to the other blocks of its page. */
export interface RestOfPage {
  /** The group keys their sections name. */
  groups: readonly string[];
  /** The field names their sections, or their own `fields`, list. */
  fields: readonly string[];
  /** One of them names nothing, so it draws the object's `highlightFields`. */
  highlightFields: boolean;
  /** The blocks before this one that hold a `'*'` too, in page order. */
  earlier: readonly EarlierRest[];
}

type Node = Record<string, unknown>;

/** The bag a key is read from: `properties` wins over the node, as `SchemaRenderer` hoists it. */
function bagOf(node: Node, key: string): Node {
  const { properties } = node;
  return isPlainObject(properties) && Object.prototype.hasOwnProperty.call(properties, key) ? (properties as Node) : node;
}
const read = (node: Node, key: string): unknown => bagOf(node, key)[key];

/** The same holder with the value at `path` replaced. */
function replaceAt(holder: unknown, [key, ...rest]: readonly (string | number)[], value: unknown): unknown {
  const next = rest.length > 0 ? replaceAt((holder as Node)[key], rest, value) : value;
  if (Array.isArray(holder)) return holder.map((entry, index) => (index === key ? next : entry));
  return { ...(holder as Node), [key]: next };
}

/** The same node with the value at `path` replaced, in the bag its first key is read from. */
function withValue(node: Node, path: readonly (string | number)[], value: unknown): Node {
  return bagOf(node, String(path[0])) === node
    ? replaceAt(node, path, value) as Node
    : { ...node, properties: replaceAt(node.properties, path, value) };
}

/** The slots a renderer draws above its `children`; the others stand below, a `footer` last. */
const LEADING_SLOTS: ReadonlySet<string> = new Set(['trigger', 'header']);

/**
 * Where a node nests other nodes, in the order it draws them: `children`, and
 * the slots its type declares (`nodeSlotsFor` in `@object-ui/types`, the one
 * declaration). The root is a page too, whatever its `type` says.
 *
 * A `body` declared as retired is the stored spelling of `children`, and one of
 * the two is drawn: `page:card` draws `body` first, the other containers
 * `children`.
 */
function nestingPaths(node: Node, isRoot: boolean): string[] {
  const declared = typeof node.type === 'string' ? nodeSlotsFor(node.type) : [];
  const slots = [...new Set([...(isRoot ? nodeSlotsFor('page') : []), ...declared.filter((slot) => !slot.retired)].map((slot) => slot.path))];
  const drawsBody = declared.some((slot) => slot.retired && slot.path === 'body')
    && (node.type === 'page:card' ? (read(node, 'body') ?? null) !== null : !read(node, 'children'));
  return [
    ...slots.filter((path) => LEADING_SLOTS.has(path)),
    drawsBody ? 'body' : 'children',
    ...slots.filter((path) => !LEADING_SLOTS.has(path) && path !== 'footer'),
    ...slots.filter((path) => path === 'footer'),
  ];
}

const gated = (conditions: readonly unknown[], holder: unknown): readonly unknown[] => {
  const gate = (holder as Node | undefined)?.visibleWhen;
  return gate === undefined || gate === null ? conditions : [...conditions, gate];
};

/**
 * Hand every `record:details` block of a tree to `visit`, in the order the page
 * lists them, and return the tree with what `visit` answers in its place. A
 * subtree nothing changed in keeps its identity. `drawn` collects each changed
 * node under the one it replaces.
 */
function mapDetails(
  root: unknown,
  visit: (block: Node, conditions: readonly unknown[]) => Node,
  drawn?: Map<object, object>,
): unknown {
  const ancestors = new Set<object>();
  const walk = (value: unknown, conditions: readonly unknown[]): unknown => {
    if (Array.isArray(value)) {
      const next = value.map((entry) => walk(entry, conditions));
      return next.some((entry, index) => entry !== value[index]) ? next : value;
    }
    if (!isPlainObject(value) || ancestors.has(value)) return value;
    const node = value as Node;
    const own = gated(conditions, node);
    let next = node;
    if (node.type === 'record:details') {
      next = visit(node, own);
    } else {
      ancestors.add(node);
      // What `SchemaRenderer` hands the renderer: `properties` over the node.
      const hoisted = isPlainObject(node.properties) ? { ...node, ...node.properties } : node;
      for (const path of nestingPaths(node, node === root)) {
        for (const { segments, value: nested } of nodeSlotValues(hoisted, path)) {
          // An item of `page:tabs` carries its own `visibleWhen`; no other slot's holder has one.
          const tab = node.type === 'page:tabs' && path !== 'children' ? (read(node, 'items') as unknown[])[segments[1] as number] : undefined;
          const walked = walk(nested, gated(own, tab));
          if (walked !== nested) next = withValue(next, segments, walked);
        }
      }
      ancestors.delete(node);
    }
    if (next !== node) drawn?.set(node, next);
    return next;
  };
  return walk(root, []);
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

const fieldNames = (list: readonly unknown[]): string[] =>
  list.map((entry) => columnIdentity(entry)).filter((name): name is string => typeof name === 'string');

/** One block, read once: which record it shows, what it names, and whether it holds `'*'`. */
interface DetailsBlock extends EarlierRest {
  record: string;
  groups: string[];
  fields: string[];
  highlightFields: boolean;
  holdsRest: boolean;
}

/**
 * Which record a block shows, as far as its metadata says: the page's own, or
 * the first row of its `dataSource`. Two blocks with the same binding show the
 * same row.
 */
function recordOf(block: Node): string {
  const binding = read(block, 'dataSource');
  return isElementDataSourceConfig(binding)
    ? JSON.stringify(binding, (_key, value) =>
        isPlainObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value)
    : '';
}

function readBlock(block: Node, conditions: readonly unknown[]): DetailsBlock {
  const authored = read(block, 'sections');
  const listed = read(block, 'fields');
  const sections = Array.isArray(authored) ? authored.filter(isPlainObject) as Node[] : [];
  const named = sections.filter((section) => !isSectionGroupsRemainder(section));
  return {
    record: recordOf(block),
    groups: strings(named.map((section) => section.group)),
    // The body is the block's sections; its own `fields` with none written.
    fields: sections.length > 0
      ? named.flatMap((section) => (typeof section.group !== 'string' && Array.isArray(section.fields) ? fieldNames(section.fields) : []))
      : Array.isArray(listed) ? fieldNames(listed) : [],
    highlightFields: authored === undefined && listed === undefined,
    holdsRest: named.length < sections.length,
    conditions,
    requiredPermissions: strings(read(block, 'requiredPermissions')),
  };
}

/**
 * The page with every `{ group: '*' }` told what the other `record:details`
 * blocks that show the same record name ({@link RestOfPage}, on the section as
 * `restOfPage`).
 *
 * For drawing only, never for saving: the key is the renderer's and the
 * protocol refuses it. A page with one such block, or with no `'*'`, is
 * returned as it is.
 *
 * What the blocks name is read as written: a block, a group or a field the
 * reader does not see, or that the block's `hideFields` drops, stays where the
 * page put it.
 *
 * @param drawn collects each node that changed, under the node it replaces, for
 *   a host that draws the page's blocks one by one (Studio's design canvas).
 */
export function withRestOfPage<Page>(page: Page, drawn?: Map<object, object>): Page {
  const blocks: DetailsBlock[] = [];
  mapDetails(page, (block, conditions) => {
    blocks.push(readBlock(block, conditions));
    return block;
  });
  if (blocks.length < 2 || !blocks.some((block) => block.holdsRest)) return page;

  let index = -1;
  return mapDetails(page, (node) => {
    index += 1;
    const self = blocks[index];
    const others = blocks.filter((block) => block !== self && block.record === self.record);
    if (!self.holdsRest || others.length === 0) return node;
    const restOfPage: RestOfPage = {
      groups: others.flatMap((block) => block.groups),
      fields: others.flatMap((block) => block.fields),
      highlightFields: others.some((block) => block.highlightFields),
      earlier: blocks
        .slice(0, index)
        .filter((block) => block.holdsRest && block.record === self.record)
        .map(({ conditions, requiredPermissions }) => ({ conditions, requiredPermissions })),
    };
    const sections = (read(node, 'sections') as unknown[]).map((section) =>
      isSectionGroupsRemainder(section) ? { ...(section as Node), restOfPage } : section);
    return withValue(node, ['sections'], sections);
  }, drawn) as Page;
}
