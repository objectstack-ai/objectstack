/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * @object-ui/types/zod - `auth:authorized-assistants` Zod Validator
 *
 * The arm for `@object-ui/app-shell`'s `auth:authorized-assistants` SDUI widget
 * (`console/connect/AuthorizedAssistantsWidget.tsx`): the signed-in person's
 * own authorized AI assistants, with a Revoke on each — the body of the
 * Account → Security → Authorized AI Assistants page `@objectstack/plugin-auth`
 * ships, served whether or not MCP is on (objectstack#39905).
 *
 * ## Why the arm lands with the registration
 *
 * `AnyComponentSchema` refuses a registered type it has no arm for, with one
 * `invalid_union` issue at `type`, so a page placing the widget could not pass
 * `safeValidateSchema` or `objectui validate`. The count of registered types
 * still refused there is ratcheted by
 * `packages/cli/src/__tests__/registered-types-validate-ratchet-10859.test.ts`,
 * which never rises, so the registration and this arm ship together.
 *
 * ## Declared from the widget's read points
 *
 * `@objectstack/spec`'s `ComponentPropsMap['auth:authorized-assistants']` is
 * an empty key set, and the widget reads no prop: the person is the session's
 * own. So the only `properties` bag it takes is `{}`, and both content
 * channels are refused by name.
 */

import { z } from 'zod';
import { BaseSchema } from './base.zod.js';
import { retirementTombstone } from './tombstone.zod.js';

/** One refusal string for both content channels of `AuthAuthorizedAssistantsSchema`. */
const AUTH_AUTHORIZED_ASSISTANTS_NEITHER_CHANNEL =
  'REFUSED — `auth:authorized-assistants` reads NEITHER content channel: its registration hands '
  + 'the node to `OwnAuthorizedAssistants`, which reads no key of it, and `SchemaRenderer` strips '
  + 'both channels out of the props bag it spreads. An authored value would render NOTHING — no '
  + 'render-time error or warning and no element; only the parser tier\'s `not-a-container` warning '
  + '(objectui#9910) noticed it, because the registration declares no `children` input. What it '
  + 'renders instead: the AI assistants the signed-in person authorized, each with a Revoke.';

/**
 * `auth:authorized-assistants` — the signed-in person's own authorized AI
 * assistants. Pinned by `../__tests__/auth-authorized-assistants-arm.test.ts`.
 */
export const AuthAuthorizedAssistantsSchema = BaseSchema.extend({
  type: z.literal('auth:authorized-assistants'),
  properties: z
    .strictObject({})
    .optional()
    .describe(
      'The `auth:authorized-assistants` props bag — the widget reads no prop, so the only bag it '
      + 'accepts is `{}`. The person is the signed-in one.',
    ),
  body: retirementTombstone(AUTH_AUTHORIZED_ASSISTANTS_NEITHER_CHANNEL),
  children: retirementTombstone(AUTH_AUTHORIZED_ASSISTANTS_NEITHER_CHANNEL),
});
