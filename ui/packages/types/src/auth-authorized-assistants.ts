/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/types - `auth:authorized-assistants` Schema
 *
 * The TypeScript twin of `zod/auth-authorized-assistants.zod.ts`.
 *
 * @module auth-authorized-assistants
 * @packageDocumentation
 */

import type { BaseSchema } from './base.js';

/**
 * `auth:authorized-assistants` — the signed-in person's own authorized AI
 * assistants, with a Revoke on each: the SDUI widget `@object-ui/app-shell`
 * registers for the Account → Security page `@objectstack/plugin-auth` ships.
 * The TypeScript twin of `zod/auth-authorized-assistants.zod.ts`'s
 * `AuthAuthorizedAssistantsSchema`, landed with the arm.
 *
 * The members are read from the widget's read points:
 *
 *  - `properties` — optional and empty: the widget reads no key of the bag.
 *    The person is the signed-in one, never a key of the node.
 *  - Neither content channel is read, so both are refused by name, the twin
 *    of the arm's two `retirementTombstone` members.
 *
 * The parity pair is `auth-authorized-assistants.zod.ts#AuthAuthorizedAssistantsSchema`
 * in `__tests__/zod-mirror-parity.test.ts`.
 */
export interface AuthAuthorizedAssistantsSchema extends BaseSchema {
  type: 'auth:authorized-assistants';
  /**
   * The props bag — the widget reads no prop, so the only bag it accepts is
   * `{}`. The person is the signed-in one.
   */
  properties?: Record<string, never>;
  /**
   * REFUSED BY NAME — `auth:authorized-assistants` reads neither content
   * channel: `OwnAuthorizedAssistants` reads no key of the node, and
   * `SchemaRenderer` strips both channels out of the props it spreads.
   *
   * @deprecated Not a channel `auth:authorized-assistants` reads — nothing renders it.
   */
  body?: never;
  /**
   * REFUSED BY NAME, for the reason `body` gives.
   *
   * @deprecated Not a channel `auth:authorized-assistants` reads — nothing renders it.
   */
  children?: never;
}
