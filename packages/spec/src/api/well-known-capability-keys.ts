// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { WellKnownCapabilities } from './discovery.zod';

/**
 * The capability vocabulary as a key list — the keys of
 * `WellKnownCapabilitiesSchema` (`discovery.zod.ts`), which serves this same
 * object as its `WELL_KNOWN_CAPABILITY_KEYS`.
 *
 * Every consumer that has to enumerate the vocabulary — the SDK getter that
 * flattens a discovery response, the three producer conformance gates — reads
 * THIS, so none of them can become a fourth dialect of the contract.
 *
 * It lives outside the schema module so the SDK's first load reaches it without
 * zod (#40029). ⛔ The schema stays the authority: `well-known-capability-keys.test.ts`
 * holds this list equal to `Object.keys(WellKnownCapabilitiesSchema.shape)`,
 * in order, so a capability added to the schema and not here goes red.
 */
export const WELL_KNOWN_CAPABILITY_KEYS: readonly (keyof WellKnownCapabilities)[] = Object.freeze([
  'comments',
  'automation',
  'cron',
  'search',
  'export',
  'chunkedUpload',
  'transactionalBatch',
  'idempotentBatch',
  'websockets',
  'files',
  'analytics',
  'ai',
  'notifications',
  'i18n',
  'hierarchyScopes',
] satisfies (keyof WellKnownCapabilities)[]);
