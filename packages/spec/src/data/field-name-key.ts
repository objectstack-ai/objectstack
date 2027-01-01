// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * The key grammar of an object's field map: a field name is lowercase
 * snake_case. ONE schema, read by every record keyed by a field name of an
 * object — `ObjectSchema.fields`, `ObjectExtensionSchema.fieldPatches`
 * (#29366) and `ObjectExtensionSchema.fields` (#29523) — so a key the field
 * map can never hold is refused where it is written, never accepted as a
 * patch that no field can match or as a field the target's own map would
 * refuse. `ActionSchema.handlerReads` (#47065) reads it too, and `object.zod.ts`
 * imports the action schema, so the grammar stands in a module of its own.
 */
export const FieldNameKeySchema = z.string().regex(/^[a-z_][a-z0-9_]*$/, {
  message: 'Field names must be lowercase snake_case (e.g., "first_name", "company", "annual_revenue")',
});
