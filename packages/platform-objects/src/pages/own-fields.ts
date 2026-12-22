// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveInjectedSystemColumns } from '@objectstack/spec/data';

/** A platform object, as far as this file reads it. */
interface PlatformObject {
  fields: Record<string, unknown>;
}

/** A section of a `record:details` block that lists its fields by name. */
export interface NamedFieldsSection {
  label: Record<string, string>;
  fields: string[];
  hideEmpty?: boolean;
}

/**
 * Every field a platform object has with no package extending it: the ones the
 * object declares, and the ones the platform adds when it registers the object
 * (the same plan the registry injects from).
 *
 * Read off the object, not listed by hand: a field the object gains later is in
 * the answer too.
 */
export function ownFieldNames(object: PlatformObject): string[] {
  return [
    ...new Set<string>([
      ...Object.keys(object.fields),
      ...resolveInjectedSystemColumns(object).names,
    ]),
  ];
}

/**
 * The properties of a `record:details` block that draws `sections` and then the
 * fields an installed package adds to `object` (#42792), under the headings of
 * their own groups or after them.
 *
 * `{ group: '*' }` draws every field no other section draws, and `hideFields`
 * names each field the object has of its own that `sections` leaves out, so
 * the added ones are all that is left. A field the platform's object gains
 * later is hidden here as well: it reaches the page only by an edit to
 * `sections`. `hideFields` also hides a field a section lists, so the fields
 * `sections` draws are taken out of it.
 *
 * With no package extending the object the block is `sections` alone, and with
 * no `sections` either it takes no space on the page.
 *
 * ⚠️ The object file must hold every field the PLATFORM gives the object. One a
 * platform package added through its own `objectExtensions` is not in
 * {@link ownFieldNames}, so it would be drawn on every deployment.
 */
export function detailsWithAddedFields(object: PlatformObject, sections: NamedFieldsSection[] = []) {
  const drawn = new Set(sections.flatMap((section) => section.fields));
  return {
    hideFields: ownFieldNames(object).filter((name) => !drawn.has(name)),
    sections: [...sections, { group: '*' }],
  };
}
