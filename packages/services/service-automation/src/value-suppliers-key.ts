// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { mergeValueSuppliers, readValueSuppliers, type ValueSupplier } from '@objectstack/core';

/**
 * The context key a run's list of value suppliers rides on
 * (`run-value-suppliers.ts`). Engine-owned, like `$rootRun`. It stands apart so
 * that a run's data context (`runtime-identity.ts`) can read the list too.
 */
export const VALUE_SUPPLIERS_CONTEXT_KEY = '$valueSuppliers';

/** The list `context` was stamped with, or `undefined`. */
export function stampedValueSuppliers(context: unknown): ValueSupplier[] | undefined {
    return readValueSuppliers((context as Record<string, unknown> | undefined)?.[VALUE_SUPPLIERS_CONTEXT_KEY]);
}

/**
 * A supplier, and the steps of the run their values came in at. Without `at`
 * it is not told where, or the run began with them. The steps stand in the
 * stored list beside the supplier's own members, so a list that a server
 * without them writes again keeps none.
 */
export interface PlacedSupplier {
    readonly supplier: ValueSupplier;
    readonly at?: readonly string[];
}

/** The list `context` was stamped with, each supplier with the steps their values came in at, or `undefined`. */
export function placedValueSuppliers(context: unknown): PlacedSupplier[] | undefined {
    const suppliers = stampedValueSuppliers(context);
    const stored = (context as Record<string, unknown[]> | undefined)?.[VALUE_SUPPLIERS_CONTEXT_KEY];
    return suppliers?.map((supplier, index) => {
        const { at } = (stored![index] ?? {}) as { at?: unknown };
        return Array.isArray(at) && at.length > 0 && at.every((step) => typeof step === 'string') ? { supplier, at: at as string[] } : { supplier };
    });
}

/** `suppliers` as a run's context stores them. */
export function storedSuppliers(suppliers: readonly PlacedSupplier[]): ValueSupplier[] {
    return suppliers.map(({ supplier, at }) => (at ? { ...supplier, at } : supplier));
}

/**
 * `suppliers` with `added`, whose values came in at the step `at`. Who is there
 * already gets the step beside their others, and stays without one where they
 * have none: that says more. `at` is `undefined` where it is not told.
 */
export function withSuppliersAt(suppliers: readonly PlacedSupplier[], added: readonly ValueSupplier[], at: string | undefined): PlacedSupplier[] {
    const all = [...suppliers];
    for (const supplier of mergeValueSuppliers(added)) {
        const place = all.findIndex((known) => mergeValueSuppliers([known.supplier, supplier]).length === 1);
        const known = all[place];
        if (!known) all.push(at === undefined ? { supplier } : { supplier, at: [at] });
        else if (at === undefined) all[place] = { supplier: known.supplier };
        else if (known.at) all[place] = { supplier: known.supplier, at: [...new Set([...known.at, at])] };
    }
    return all;
}
