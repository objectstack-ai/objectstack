// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40481] The other spelling of a metadata type, read by OWN key.
 *
 * `PLURAL_TO_SINGULAR` and `SINGULAR_TO_PLURAL` are ordinary objects, so a
 * bare index with a client-supplied `/meta/:type` segment resolves inherited
 * members: `constructor` answers the `Object` function, `toString` a prototype
 * method. The old spelling here, `PLURAL_TO_SINGULAR[type] ??
 * SINGULAR_TO_PLURAL[type]`, handed that member to the store as a `type`
 * filter value, the store refused it and the single-item read and delete
 * answered 503 where an unknown word (`fieldz`) answers 404 / 200.
 *
 * The one-way folds already carry the own-key guard in `@objectstack/spec`
 * (`pluralToSingular`, `singularToPlural`: each returns its input when the
 * word is not an own key). This is the two-way fold built on them: the
 * singular for a plural, the plural for a singular, `undefined` for any other
 * word. No word is both a plural and a singular key, and no entry maps a
 * word to itself, so "the fold changed the word" is exactly "the word is an
 * own key of that map".
 */

import { pluralToSingular, singularToPlural } from '@objectstack/spec/shared';

/** The other spelling of `type` (plural ⇄ singular), or `undefined` when `type` is in neither map as an own key. */
export function otherCollectionSpelling(type: string): string | undefined {
    const singular = pluralToSingular(type);
    if (singular !== type) return singular;
    const plural = singularToPlural(type);
    return plural !== type ? plural : undefined;
}
