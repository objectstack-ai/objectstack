// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { FieldCoerceError } from './import-coerce.js';

/**
 * One cell error as the `errors` of an import row carries it, for rows and for
 * documents alike. A member the error does not have is left out, so the answer
 * holds no key set to `undefined`.
 */
export function reportedCellError({ field, code, message, scope, perCompany }: FieldCoerceError): FieldCoerceError {
  return { field, code, message, ...(scope ? { scope } : {}), ...(perCompany ? { perCompany } : {}) };
}
