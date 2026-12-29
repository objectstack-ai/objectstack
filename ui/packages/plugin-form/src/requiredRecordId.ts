/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The one `id` a form asks for (objectstack#46593).
 *
 * The platform makes the id of a record it stores, so no form shows or writes
 * one (`SERVER_OWNED_FIELD_NAMES`). An external object maps the key of somebody
 * else's table, and that key can be a value only the person knows, such as an
 * order number. Such an object declares its `id` required, and then a CREATE
 * form asks for it. An edit never does: there the id addresses the record.
 *
 * Both halves of the form ask {@link createAsksForId}, so what is drawn and what
 * is sent cannot disagree: `filterSystemFields` and {@link withRequiredRecordId}.
 */

import { platformProvisionsStorage } from '@objectstack/spec/browser-safe';
import { fieldStaticallyReadOnlyByHand } from '@object-ui/core';

const RECORD_ID = 'id';

/** Does a create of this object need an `id` from the person? */
export function createAsksForId(objectSchema: unknown): boolean {
  const def = (objectSchema as { fields?: Record<string, { required?: unknown } | undefined> } | null | undefined)?.fields?.[RECORD_ID];
  return def?.required === true && !fieldStaticallyReadOnlyByHand(def as never) && !platformProvisionsStorage(objectSchema);
}

/**
 * A create's `payload` with the id the person typed, where the object needs one
 * and the caller may write it. A blank is left out: the form's own `required`
 * stops it first, and the server names the field.
 */
export function withRequiredRecordId(
  payload: Record<string, unknown>,
  values: Record<string, unknown> | null | undefined,
  objectSchema: unknown,
  canEdit?: (fieldName: string) => boolean,
): Record<string, unknown> {
  const id = values?.[RECORD_ID];
  if (id === undefined || id === null || id === '') return payload;
  if (!createAsksForId(objectSchema) || canEdit?.(RECORD_ID) === false) return payload;
  return { ...payload, [RECORD_ID]: id };
}
