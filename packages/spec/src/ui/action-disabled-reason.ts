// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { InlineLocaleMapSchema } from './i18n.zod';
import { NON_BLANK_STRING } from '../shared/refinement-projection';

const DISABLED_REASON_BLANK =
  'a blank `disabledReason` would replace the console\'s default reason, "Not available for this '
  + 'record", with an empty tooltip. Write the sentence that says what is missing (e.g. "An '
  + 'approved legal review is required first."), or omit the key to keep the default.';

/**
 * [#26619] `disabledReason` — the sentence a greyed action shows to say WHY it
 * is unavailable, beside the `disabled` predicate that greys it.
 *
 * An I18nLabel (a plain string translated at
 * `objects.OBJECT._actions.ACTION.disabledReason`, or an inline locale map),
 * so it takes the copy keys' translation route and not a predicate's. It is
 * DISPLAY ONLY, and both halves of that are the contract:
 *
 * - it never enters the server's admission — a disabled action that is called
 *   anyway is refused by its own rules (a hook, `requiredPermissions`), never
 *   by this text, so a wrong reason misleads a reader and leaks nothing;
 * - it is not an expression — no lint or evaluator reads it as a condition,
 *   and a predicate-looking value is just a sentence.
 *
 * A blank string is refused: it would replace the console's default, "Not
 * available for this record", with an empty tooltip. Omitting the key is how
 * an author keeps that default. The rule is {@link NON_BLANK_STRING}, so the
 * published JSON Schema carries it too (`minLength` + a `\S` pattern) rather
 * than accepting a document the parse refuses. The locale-map arm is
 * `InlineLocaleMapSchema` unchanged — the I18nLabel every other copy key takes.
 *
 * One slot for the two carriers that grey an action: `ActionSchema`
 * (`action.zod.ts`) and an `action:group` / `action:menu` member
 * (`component.zod.ts`, #41390). It lives in its own module so
 * `component.zod.ts` can read it without the `export *` in `ui/index.ts`
 * publishing it.
 */
export const actionDisabledReason = () => z.union([
  z.string().refine(NON_BLANK_STRING, { message: DISABLED_REASON_BLANK }),
  InlineLocaleMapSchema,
]);
