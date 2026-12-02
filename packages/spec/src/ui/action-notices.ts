// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { NON_BLANK_STRING, requiredOneOf } from '../shared/refinement-projection';
import { strictObject } from '../shared/strict-object';
import { AlertSeveritySchema } from './alert-severity';
import { InlineLocaleMapSchema } from './i18n.zod';

/**
 * `ActionSchema.notices` — notices the dialog an action opens before it runs
 * draws above its description, each while its condition holds.
 *
 * The case it exists for: an action whose outcome depends on a fact about the
 * deployment or the record that the user cannot see from the form — the
 * platform's invite actions on a deployment that delivers no mail, a quote
 * action on a quote past its expiry — needs to say so BEFORE the click, not
 * only in the toast after it. Until this key an author had no declared place
 * for that sentence: `description` is unconditional, and the alternatives
 * were twin actions per condition or console chrome keyed by action name.
 *
 * ## The vocabulary is `record:alert`'s
 *
 * Each notice takes the record page banner's own field names — `severity`
 * (the one closed set in `alert-severity.ts`, mounted by both), `title`,
 * `body`, and `visible` for its condition — so an author who knows one
 * surface knows the other. It takes a SUBSET: the banner's `icon`, `action`,
 * `dismissible` and `dismissKey` are not declared here. A notice is plain
 * text in this version — no markup, no link, no button — and a dialog is
 * gone the moment it closes, so there is nothing to dismiss or remember.
 *
 * ## Named, so each notice has a stable translation key
 *
 * The key is a map from a snake_case notice name to the notice, the shape
 * `outcomeMessages` takes for the same reason: the name is the notice's
 * translation address, `objects.OBJECT._actions.ACTION.notices.NAME.title` /
 * `.body` (`globalActions.ACTION.notices.NAME.*` for an object-less action),
 * which an array index could not give — reordering or inserting one would
 * silently move every translation after it. Several notices are drawn in the
 * order they are declared, each judged on its own condition.
 *
 * ## The condition reads the scope the action's own predicates read
 *
 * `visible` is the shape the action's `visible` and `disabled` take (a
 * boolean literal, a CEL string or a `{ dialect, source }` envelope), handed
 * in from `action.zod.ts` so the three cannot drift apart, and it is judged
 * against the same scope — the record the surface holds, the signed-in user,
 * `features` — with no new root: it does not see the values typed into the
 * dialog. Omitted, the notice is drawn whenever the dialog is.
 *
 * ## Display only
 *
 * No door reads a notice. The action's endpoint, its `outcome` answer and its
 * outcome copy are the same with or without one, and a notice that is wrong
 * or not drawn misleads a reader and gates nothing; the server's own rules
 * stay the authority on what the action does.
 *
 * Lives in its own module, beside `action.zod.ts` rather than in it, and
 * takes the condition schema as an argument rather than importing it, so the
 * file-local `ActionConditionInputSchema` stays the one source.
 */

const ACTION_NOTICE_HISTORY =
  'Until this shape was closed these were dropped silently: the notice still parsed, and the '
  + 'dialog drew it without whatever the key was meant to say or style.';

/**
 * A notice's `title` / `body`: an I18nLabel — a plain string, translated at
 * the notice's address, or an inline locale map. Plain text, never a
 * template: the copy keys' `${record.*}` interpolation is not declared here,
 * so a `${` in a notice is drawn as written. A blank string is refused: it
 * would draw an empty line in the dialog.
 */
const noticeText = (key: 'title' | 'body') => z.union([
  z.string().refine(NON_BLANK_STRING, {
    message:
      `a blank notice \`${key}\` would draw an empty line in the action's dialog. Write the `
      + 'sentence, or omit the key.',
  }),
  InlineLocaleMapSchema,
]);

/**
 * One notice, given the action's condition schema. A factory for the reason
 * the module header names: the condition is `action.zod.ts`'s file-local
 * `ActionConditionInputSchema`, passed in.
 */
export const actionNoticeSchema = <C extends z.ZodType>(condition: C) => strictObject({
  surface: 'this action notice',
  history: ACTION_NOTICE_HISTORY,
  aliases: {
    // The record banner's own aliases for `visible` (`RecordAlertProps`), and
    // the action's (`showWhen`): the words an author brings from either
    // neighbouring surface for the same condition.
    visibleWhen: 'visible', visibility: 'visible', showWhen: 'visible',
    // The words for the sentence itself on neighbouring surfaces: a toast's
    // `message`, an element's `text`, the dialog's own `description`.
    message: 'body', text: 'body', description: 'body',
    level: 'severity',
    // The translation entry's own alias for the same leaf (`translation.zod.ts`).
    label: 'title',
  },
  guidance: {
    action: 'A notice carries no button in this version: it says what to do in words, in its '
      + '`body`. `record:alert`\'s `action` is a record page banner\'s, not an action notice\'s.',
    icon: 'A notice draws the default icon of its `severity`; it declares no `icon` of its own.',
    dismissible: 'A notice is drawn while the dialog is open and gone when it closes, so there is '
      + 'nothing to dismiss. Narrow when it is drawn with `visible` instead.',
    dismissKey: 'A notice is never dismissed, so it has no `dismissKey`. Narrow when it is drawn '
      + 'with `visible` instead.',
  },
}, {
  severity: AlertSeveritySchema.optional().describe('Notice severity, `record:alert`\'s closed set: `info`, `warning`, `error` or `success`. Styles the notice and picks its icon. Renderer default: `info`.'),
  title: noticeText('title').optional().describe('Notice title — plain text, a string or an inline locale map ({ en, "zh-CN", … }); translated at `objects.OBJECT._actions.ACTION.notices.NAME.title` (`globalActions.ACTION.notices.NAME.title` for an object-less action). No markup, link or template. A blank title is refused.'),
  body: noticeText('body').optional().describe('Notice body — plain text, a string or an inline locale map; translated at `objects.OBJECT._actions.ACTION.notices.NAME.body` (`globalActions.ACTION.notices.NAME.body` for an object-less action). Says in words what to do; no markup, link or template. A blank body is refused.'),
  visible: condition.optional().describe('When the notice is drawn — the shape and the scope of the action\'s own `visible`: a boolean literal, a CEL string or a `{ dialect, source }` envelope, judged against the record the surface holds, the signed-in user and `features`. It does not see the values typed into the dialog. Omit to draw the notice whenever the dialog opens.'),
}).refine(requiredOneOf(['title', 'body']), {
  message:
    'A notice with neither `title` nor `body` draws nothing in the dialog. Write the sentence the '
    + 'user should read before submitting, in `body` (and a short `title` if it helps), or drop the '
    + 'notice.',
  path: ['body'],
});

/** The `notices` map, given the action's condition schema. */
export const actionNoticesSchema = <C extends z.ZodType>(condition: C) =>
  z.record(SnakeCaseIdentifierSchema, actionNoticeSchema(condition));

/**
 * An action opens a dialog before it runs only for a declared `confirmText`
 * (the confirm dialog of a param-less action) or a non-empty `params` array
 * (the param dialog) — the console's action runner, objectui
 * `ActionRunner.execute`. `notices` on any other action parses clean and is
 * never drawn, the ADR-0078 shape, so it is refused: the predicate the
 * `ActionSchema` refinement reads.
 */
export function declaresNoticesWithoutDialog(data: {
  notices?: unknown;
  confirmText?: unknown;
  params?: unknown;
}): boolean {
  return data.notices != null
    && data.confirmText == null
    && !(Array.isArray(data.params) && data.params.length > 0);
}

export const NOTICES_WITHOUT_DIALOG_REFUSAL = {
  message:
    '`notices` are drawn in the dialog an action opens before it runs: the confirm dialog of an '
    + 'action that declares `confirmText`, or the param dialog of one that declares `params`. This '
    + 'action declares neither, so it runs on click, opens no dialog, and its notices would never '
    + 'show. Declare the `confirmText` question or the `params` the dialog collects, or drop '
    + '`notices`.',
  path: ['notices'],
};
