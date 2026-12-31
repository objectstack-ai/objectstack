// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] What a permission set or a position gives and takes, for the
 * plan of a push. Whoever pushes one decides what people may do on the server,
 * so the plan says it object by object, right by right.
 *
 * Who holds a set or a position is data of the server. No command reads it.
 */

import { differencesOf } from './differences.js';
import { sameValue, type StoredItem } from './documents.js';
import type { Document } from './package-source.js';
import { readAs } from './stored-form.js';

type Value = Record<string, unknown>;
type Item = Pick<StoredItem, 'type' | 'body'>;

const recordOf = (v: unknown): Value => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Value : {});
const namesIn = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
export const quoted = (names: readonly string[]): string => names.map((name) => `'${name}'`).join(', ');

/** `allowDeleteOwn` is `delete own`, and `viewAllRecords` is `view all records`. */
const rightOf = (key: string): string => key.replace(/^allow/, '').replace(/[A-Z]/g, (c, at: number) => `${at > 0 ? ' ' : ''}${c.toLowerCase()}`);

/** What says no right: how a set is called, and the parts that are named on their own. */
const SAID_APART = new Set(['name', 'label', 'description', 'objects', 'isDefault', 'permissionSets', 'renamedFrom', 'systemPermissions']);

/** A line for each right that a set or a position gives or takes, or nothing for an item of another type. */
export function accessLines(item: Item, stored: Item | undefined): string[] {
  if (item.type !== 'permission' && item.type !== 'position') return [];
  const [is, was] = [readAs(item.type, item.body), stored ? readAs(item.type, stored.body) : {}];
  const rest = (body: Value): Value => ({
    ...Object.fromEntries(Object.entries(body).filter(([key, v]) => !SAID_APART.has(key) && !(stored === undefined && v === false))),
    // A line for each entry, also when the whole map is new or gone.
    fields: recordOf(body.fields), tabPermissions: recordOf(body.tabPermissions), rowLevelSecurity: byName(body.rowLevelSecurity),
  });
  return [...(item.type === 'permission' ? rightsOf(was, is) : holdingsOf(was, is)), ...differencesOf(rest(was), rest(is), { whole: true })];
}

/** Row-level policies by their names, so that one more or one less is said by its name. Two of one name stay a list. */
function byName(policies: unknown): unknown {
  const list = Array.isArray(policies) ? policies.map(recordOf) : [];
  const named = new Map(list.map(({ name, ...policy }) => [String(name), policy]));
  return named.size === list.length ? Object.fromEntries(named) : list;
}

const added = (key: string, from: Value, to: Value): string[] => namesIn(to[key]).filter((name) => !namesIn(from[key]).includes(name));

function rightsOf(was: Value, is: Value): string[] {
  const out: string[] = [];
  const [before, after] = [recordOf(was.objects), recordOf(is.objects)];
  for (const object of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [a, b] = [recordOf(before[object]), recordOf(after[object])];
    if (sameValue(a, b)) continue;
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const [gives, takes] = [[a, b], [b, a]].map(([less, more]) => keys.filter((key) => more![key] === true && less![key] !== true).map(rightOf));
    const others = keys.filter((key) => [a[key], b[key]].some((v) => v !== undefined && typeof v !== 'boolean') && !sameValue(a[key], b[key]))
      .map((key) => `\`${key}\` is ${JSON.stringify(b[key]) ?? 'gone'}${a[key] === undefined ? '' : `, was ${JSON.stringify(a[key])}`}`);
    const said = [...(gives!.length > 0 ? [`gives ${gives!.join(', ')}`] : []), ...(takes!.length > 0 ? [`takes ${takes!.join(', ')}`] : []), ...others];
    if (said.length > 0) out.push(`on '${object}': ${said.join('; ')}`);
  }
  const [gives, takes] = [added('systemPermissions', was, is), added('systemPermissions', is, was)];
  if (gives.length > 0) out.push(`capabilities given: ${quoted(gives)}`);
  if (takes.length > 0) out.push(`capabilities taken: ${quoted(takes)}`);
  if ((was.isDefault === true) !== (is.isDefault === true)) {
    out.push(is.isDefault === true ? 'proposed for every member (`isDefault`): an administrator accepts it in Setup' : 'no longer proposed for every member (`isDefault`)');
  }
  return out;
}

function holdingsOf(was: Value, is: Value): string[] {
  const [gives, takes, renamed] = [added('permissionSets', was, is), added('permissionSets', is, was), added('renamedFrom', was, is)];
  return [
    ...(gives.length > 0 ? [`gives whoever holds it ${quoted(gives)}`] : []),
    ...(takes.length > 0 ? [`takes ${quoted(takes)} from whoever holds it`] : []),
    ...(renamed.length > 0 ? [`the server moves everyone who holds ${quoted(renamed)} to it (\`renamedFrom\`)`] : []),
  ];
}

/**
 * The permission sets that the files' positions give and nobody has, neither
 * the files nor the server, by position. The server takes such a name without
 * a word and gives the holder nothing for it. It is asked only when a position
 * names a set that the files do not hold.
 */
export async function setsOfNobody(docs: Iterable<Document>, onServer: () => Promise<ReadonlySet<string>>): Promise<Array<{ position: string; sets: string[] }>> {
  const all = [...docs];
  const own = new Set(all.filter(({ type }) => type === 'permission').map(({ name }) => name));
  const beside = all.filter(({ type }) => type === 'position')
    .map(({ name, value }) => ({ position: name, sets: namesIn(value.permissionSets).filter((set) => !own.has(set)) }))
    .filter(({ sets }) => sets.length > 0);
  if (beside.length === 0) return [];
  const held = await onServer();
  return beside.map(({ position, sets }) => ({ position, sets: sets.filter((set) => !held.has(set)) })).filter(({ sets }) => sets.length > 0);
}
