// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';

/**
 * The body of the packaged-metadata activation switch (ADR-0126 §7.2, §8;
 * ADR-0131 D6), read by both `_activation` doors through one reader:
 *
 * - `POST /api/v1/actions/_activation/:object/:action` switches one packaged
 *   action (`:object` is `global` for an action that belongs to no object);
 * - `POST /api/v1/security/_activation/:type/:name` switches one position,
 *   permission set, declared sharing rule, declared webhook, declared queue,
 *   declared assignment rule or customer agent (and its addressed forms,
 *   `.../webhook/:ns/:name` and `?package=`).
 *
 * The flow toggle (`POST /api/v1/automation/:name/toggle`,
 * `ToggleFlowRequestSchema`) follows the same rule: the direction lives
 * only in the body, so the body must state it.
 *
 * Closed, and `enabled` is required. A body that names no direction (`{}`, no
 * body, `null`) is refused `400 VALIDATION_FAILED` with one field row
 * `{ field: 'enabled', code: 'required' }`, and nothing is switched: the item an
 * administrator switched off is never switched back on by a request that did
 * not say so. An undeclared key is refused on that key (`unknown_field`), a
 * non-boolean `enabled` on `enabled` (`invalid_type`).
 *
 * @example POST /api/v1/security/_activation/permission/sales_rep
 * { "enabled": false }
 */
export const ActivationRequestSchema = lazySchema(() => z.object({
  enabled: z.boolean().describe(
    'Whether the item is switched on (`true`) or off (`false`) for this deployment. Required: a body '
    + 'without it is refused 400 `VALIDATION_FAILED` on `enabled` (`required`) and nothing is switched.',
  ),
}).strict().describe(
  'Body of the packaged-metadata activation switch (`POST /api/v1/actions/_activation/:object/:action`, '
  + '`POST /api/v1/security/_activation/:type/:name`): exactly `{ enabled: boolean }`.',
));
export type ActivationRequest = z.input<typeof ActivationRequestSchema>;
/** Post-parse shape of {@link ActivationRequest} (ADR-0122). */
export type ActivationRequestParsed = z.infer<typeof ActivationRequestSchema>;
