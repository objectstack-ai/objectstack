/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Does one related-list entry name this list (objectstack#27069)? The entry
 * is an `ObjectSchema.relatedLists` item or a field group's `relatedList`, as
 * `@objectstack/spec` spells both: a bare child object name names every list
 * of that child; `object.field` names the one FK.
 *
 * A record pointer's list of a child that ALSO holds a lookup / master_detail
 * to the object (objectstack#40888, `byFieldOnly`) is the one exception: the
 * bare name keeps naming those FK lists alone, and only `child.field` names
 * the pointer list. `deriveRelatedLists` sets the flag on the list it returns.
 *
 * The ONE reading of an entry. It lives here, below the console, because the
 * synthesized record page reads it (`bodyTablePlacement`, the field group
 * that places a body table, and `arrangeDeclaredTabs`, the tab strip's
 * order); app-shell's derivation and related-list order, the installed-tabs
 * ranking and the Studio editors that author entries import it from this
 * package.
 */
export function relatedListEntryNames(
  entry: string,
  list: { childObject: string; referenceField: string; byFieldOnly?: boolean },
): boolean {
  const dot = entry.indexOf('.');
  if (dot === -1) return list.byFieldOnly !== true && list.childObject === entry;
  return list.childObject === entry.slice(0, dot) && list.referenceField === entry.slice(dot + 1);
}
