// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field spec a FLAT `SchemaForm` row (a schema with no form layout — the
 * console's create forms) builds from its raw JSON-schema property.
 *
 * Two non-standard keys on the property are honoured, both written by the
 * console itself, never by an author:
 *
 *  - `widget` — a rich picker for the row (`object: { widget: 'ref:object' }`
 *    in `./anchors.ts`), honoured since the create forms gained a schema;
 *  - `formField` — the row's presentation in the reader's language (`label`,
 *    `helpText`, `options`), written by `./create-form-locale.ts`
 *    (objectstack#39710). Spread as it is, so the source label stamped on it
 *    (`./field-source-label.ts`) rides through to the machine-name hint.
 *
 * A property declaring neither gets no spec, and the row reads its schema's own
 * title and description, as before.
 */

import type { FormFieldSpec } from './form-spec.js';

/** The spec for flat row `field`, or `undefined` when its property declares no presentation. */
export function flatRowFieldSpec(field: string, prop: unknown): FormFieldSpec | undefined {
  if (!prop || typeof prop !== 'object') return undefined;
  const { widget, formField } = prop as { widget?: unknown; formField?: unknown };
  const presentation = formField && typeof formField === 'object' ? (formField as Partial<FormFieldSpec>) : undefined;
  if (!widget && !presentation) return undefined;
  return {
    ...presentation,
    field,
    ...(widget ? { widget: widget as FormFieldSpec['widget'] } : {}),
  } as FormFieldSpec;
}
