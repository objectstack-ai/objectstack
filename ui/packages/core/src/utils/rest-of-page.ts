/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
import { columnIdentity } from './column-identity.js';
import { isPlainObject } from './is-plain-object.js';
import { isElementDataSourceConfig } from '../data-scope/element-data-source.js';

/** An earlier block that holds `'*'`: it draws the rest where the reader sees it. */
export interface EarlierRest {
  /** Every `visibleWhen` in front of the block: its own and its containers'. */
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

/**
 * Where a page nests its nodes, in reading order: a page's `regions`, a
 * region's `components`, a container's `children`, the `items` of tabs and
 * accordions, a card's `footer`. `body` is the stored spelling a container
 * still draws when it has no `children`.
 */
const NESTING_KEYS = ['regions', 'components', 'children', 'body', 'items', 'footer'] as const;

/** The bag a key is read from: `properties` wins over the node, as `SchemaRenderer` hoists it. */
function bagOf(node: Node, key: string): Node {
  const { properties } = node;
  return isPlainObject(properties) && Object.prototype.hasOwnProperty.call(properties, key) ? (properties as Node) : node;
}
const read = (node: Node, key: string): unknown => bagOf(node, key)[key];

/** The same node with `key` replaced in the bag it is read from. */
function withKey(node: Node, key: string, value: unknown): Node {
  return bagOf(node, key) === node
    ? { ...node, [key]: value }
    : { ...node, properties: { ...(node.properties as Node), [key]: value } };
}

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
    const own = node.visibleWhen === undefined || node.visibleWhen === null ? conditions : [...conditions, node.visibleWhen];
    let next = node;
    if (node.type === 'record:details') {
      next = visit(node, own);
    } else {
      ancestors.add(node);
      for (const key of NESTING_KEYS) {
        if (key === 'body' && Array.isArray(read(node, 'children'))) continue;
        const nested = read(node, key);
        if (nested === null || typeof nested !== 'object') continue;
        const walked = walk(nested, own);
        if (walked !== nested) next = withKey(next, key, walked);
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
 * reader does not see stays where the page put it.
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
    return withKey(node, 'sections', sections);
  }, drawn) as Page;
}
