// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readValueSuppliers, type ValueSupplier } from '@objectstack/core';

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
