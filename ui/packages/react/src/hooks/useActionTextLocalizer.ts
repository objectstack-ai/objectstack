/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `useActionTextLocalizer` — the ONE place a declared action's authored,
 * user-visible strings are resolved against the active locale's bundle.
 *
 * ## Why this hook exists (objectui#4265)
 *
 * A TranslationBundle entry for an action carries THREE keys, all under the
 * same `_actions.<name>.*` node:
 *
 * ```ts
 * convert_lead: {
 *   label: '...',           // the button
 *   confirmText: '...',     // the confirm dialog BODY
 *   successMessage: '...',  // the success toast
 * }
 * ```
 *
 * `useObjectLabel()` has always exposed a resolver for each of them
 * (`actionLabel` / `actionConfirm` / `actionSuccess`, one `resolve()` and one
 * key convention behind all three). What drifted is the CALL SITES: some
 * render surfaces called all three, others called only `actionLabel`. On those
 * surfaces one bundle entry met two fates — the button rendered the
 * translation while the confirm dialog rendered the authored English literal,
 * which is exactly what objectui#4265 reports.
 *
 * So this is deliberately NOT a new resolution dialect. It is a single
 * application of the existing resolvers over the three keys, so a surface can
 * no longer localize one of them and forget the others: there is one function
 * to call, and it can only do all three.
 *
 * ## Pinned semantics
 *
 * - **Fallback**: no bundle entry, or an entry lacking the key, renders the
 *   AUTHORED text. That is `useObjectLabel`'s own fallback contract; nothing
 *   here overrides it.
 * - **A nameless action is not translatable.** Without `action.name` there is
 *   no `_actions.<name>` key to look up, so the literals pass through —
 *   collapsed to the active language like every other caller's (below), since
 *   an inline action (`element:button`) is often nameless (objectui#12757).
 * - **The entry is keyed on the action's own object** (objectui#11439): its
 *   declared `objectName`, else the host object the caller draws it on — the
 *   object `translateObject` in `@objectstack/spec` stamps on an embedded
 *   action. Only an action with neither reads `globalActions.<name>`; a bound
 *   action never does (see `actionSuffixes` in `@object-ui/i18n`). The
 *   runtime-side resolvers (`useConsoleActionRuntime`, `RecordDetailView`)
 *   already key the param / description / result-dialog copy the same way, so
 *   one action reads one bundle node on every surface.
 * - **`confirmText` / `successMessage` are resolved only when the action
 *   DECLARES them.** A bundle must not be able to bolt a confirmation gate
 *   onto an action whose metadata never asked for one (nor a success toast).
 *   Translation localizes what exists; it does not add behaviour. This mirrors
 *   what the already-correct call sites (`RecordDetailView`, `ObjectView`,
 *   `DeclaredActionsBar`) each spelled out by hand.
 * - **`outcomeMessages` follows the same rule, entry by entry**
 *   (`@objectstack/spec` 17.6.0, objectui#11344): each outcome the action
 *   declares resolves `_actions.<name>.outcomeMessages.<outcome>`; a bundle
 *   entry for an outcome the action does not declare is never read, so a
 *   bundle cannot add copy for an answer the author never wrote one for.
 * - **`label`, `confirmText`, `successMessage`, `errorMessage`, `description`
 *   and each `outcomeMessages` entry are reduced through `pickLocalized`
 *   first**, because each is an `I18nLabel` — a string or an inline per-locale map. The map is collapsed to the active language
 *   BEFORE it is offered to the bundle as the fallback, so a per-locale
 *   literal and a bundle entry cannot disagree about what "the authored text"
 *   is, and the action runner, which has no language, only ever receives a
 *   string. `errorMessage` has no bundle key (the spec's action translation
 *   declares none), so the collapse is all it gets (objectui#12757).
 * - **`description` is collapse-only too** (objectstack#29249): the line the
 *   param dialog draws under its title is an `I18nLabel` on an inline action
 *   (`InlineActionSchema` picks it), so a locale map collapses to the active
 *   language here, before the runner and the dialog, which have no language,
 *   receive it. Its bundle entry (`_actions.<name>.description`) is NOT read
 *   here: the param-collection host resolves it (`actionDescription` in
 *   `useConsoleActionRuntime`), over the string this hook hands on. An action
 *   that declares none gains no key, so the dialog keeps its generic line.
 * - **`disabledReason` follows the same declared-only rule**
 *   (objectstack#26619): the reason a greyed action gives resolves
 *   `_actions.<name>.disabledReason` only when the action declares one, after
 *   its `I18nLabel` map is collapsed like `label`. A bundle entry for an action
 *   that declares none is never read, so every such action keeps the
 *   surface's default reason ("Not available for this record"). It is display
 *   copy only: nothing here, nor the runner, reads it as a condition.
 * - **`cancelText` follows the same declared-only rule** (objectstack#28879):
 *   the dismiss label of the action's confirm dialog resolves
 *   `_actions.<name>.cancelText` only when the action declares one, after its
 *   `I18nLabel` map is collapsed like `label`, so the runner hands the confirm
 *   dialog one string. A bundle entry for an action that declares none is never
 *   read, and every such dialog keeps its default "Cancel".
 * - **The success copy stays a template.** A `${result.*}` token, in a bundle
 *   entry or in the authored text, passes through this hook untouched: the
 *   action has not run yet, so there is no result to read. The runner fills
 *   the token in after the action succeeds, through the same `${result.*}`
 *   scope `onSuccess.navigate` reads — one interpolation, in one place.
 * - **The `template` envelope keeps its shape** (objectui#13367, the renderer
 *   half of objectstack#24814). `confirmText`, `successMessage`,
 *   `errorMessage`, `description` and each `outcomeMessages` entry
 *   (objectstack#27948) may
 *   arrive as `{ dialect: 'template', source }` instead of a string. The
 *   envelope is not an `I18nLabel` map — read as one it would
 *   collapse to its first string value, the word `template` — so its `source`
 *   is what the bundle's fallback and answer replace, and the runner receives
 *   the envelope and fills its `{{ }}` holes (`ActionRunner`'s copy reads).
 */

import { useMemo } from 'react';
import { isActionCopyEnvelope } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation, pickLocalized } from '@object-ui/i18n';
import { isConfigBag } from '../utils/configBag.js';

export interface ActionTextLocalizerOptions {
  /**
   * Last-resort display text, used only when the action declares neither a
   * `label` nor a `name` (e.g. a positional `Action 3` placeholder).
   */
  fallbackLabel?: string;
}

/**
 * Returns a copy of `action` with `label` — plus `confirmText`,
 * `successMessage`, `errorMessage`, `description`, `outcomeMessages`,
 * `disabledReason` and `cancelText` when the action declares them —
 * resolved from the active locale's bundle, falling back to the authored
 * literals (`errorMessage` and `description` are collapsed to the active
 * language only; neither reads the bundle here). `objectName` is the host object the action is drawn on; the
 * action's own declared `objectName` wins over it when present.
 */
export type ActionTextLocalizer = <T extends Record<string, any>>(
  objectName: string | undefined,
  action: T,
  options?: ActionTextLocalizerOptions,
) => T;

/** The declared `I18nLabel` copy, besides `label`, that reaches the runner. */
const DECLARED_COPY_KEYS = ['confirmText', 'successMessage', 'errorMessage', 'description'] as const;

/**
 * Collapse one declared copy value to the active language: an `I18nLabel`
 * through `pickLocalized`, a `template` envelope as itself (its `source` is
 * already one string; see "The `template` envelope keeps its shape").
 */
function collapseCopy(copy: unknown, language: string): unknown {
  return isActionCopyEnvelope(copy) ? copy : pickLocalized(copy, language);
}

/**
 * Hand a collapsed copy value to a bundle resolver as its fallback, and put
 * the answer back in the value's own shape: a string stays the resolver's
 * answer, an envelope keeps every member but `source`. An envelope with no
 * string `source` offers no fallback, so it comes back unchanged unless the
 * bundle holds an entry for the key.
 */
function resolveCopy(
  copy: unknown,
  resolve: (fallback: string | undefined) => string | undefined,
): unknown {
  if (!isActionCopyEnvelope(copy)) return resolve(copy as string | undefined);
  const source = typeof copy.source === 'string' ? copy.source : undefined;
  const answer = resolve(source);
  return answer === undefined || answer === source ? copy : { ...copy, source: answer };
}

/**
 * An action's `notices` map with each notice's `title` / `body` resolved: the
 * bundle entry at the notice's name first (`resolve`), then the authored
 * `I18nLabel` collapsed to `language`. A text that resolves to nothing is
 * dropped from its notice, never left as a locale map; the notice's other keys
 * (`severity`, `visible`) pass through untouched. Shared by the dispatching
 * surface (this hook, for the confirm dialog) and the console's param-dialog
 * handler.
 */
export function localizeActionNotices(
  notices: Record<string, unknown>,
  resolve: (notice: string, attr: 'title' | 'body', fallback: string | undefined) => string | undefined,
  language: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, declared] of Object.entries(notices)) {
    if (!isConfigBag(declared)) continue;
    const notice: Record<string, unknown> = { ...declared };
    for (const attr of ['title', 'body'] as const) {
      if (declared[attr] === undefined) continue;
      const text = resolve(name, attr, pickLocalized(declared[attr] as never, language) || undefined);
      if (text) notice[attr] = text;
      else delete notice[attr];
    }
    out[name] = notice;
  }
  return out;
}

export function useActionTextLocalizer(): ActionTextLocalizer {
  const { actionLabel, actionConfirm, actionSuccess, actionOutcome, actionDisabledReason, actionCancelText, actionNoticeText } = useObjectLabel();
  const { language } = useObjectTranslation();

  return useMemo<ActionTextLocalizer>(() => {
    return (<T extends Record<string, any>>(
      objectName: string | undefined,
      action: T,
      options?: ActionTextLocalizerOptions,
    ): T => {
      if (!action || typeof action !== 'object') return action;

      // An `I18nLabel` map collapses to the active language here, so what the
      // bundle receives as its fallback is always a plain string.
      const authoredLabel = pickLocalized((action as any).label, language);
      const name = typeof (action as any).name === 'string' && (action as any).name
        ? ((action as any).name as string)
        : undefined;
      const displayLabel = authoredLabel || name || options?.fallbackLabel || '';

      // Every declared `I18nLabel` copy collapses the same way, so neither the
      // bundle fallbacks below nor the nameless return hand the runner a map.
      const collapsed: Record<string, any> = { ...action, label: displayLabel };
      let changed = displayLabel !== action.label;
      for (const key of DECLARED_COPY_KEYS) {
        const declaredCopy: unknown = action[key];
        if (declaredCopy === undefined) continue;
        collapsed[key] = collapseCopy(declaredCopy, language);
        if (collapsed[key] !== declaredCopy) changed = true;
      }

      // The greyed action's reason is an `I18nLabel` too, collapsed the same
      // way; it never reaches the runner, so it is held apart from the copy
      // keys above.
      const declaredReason: unknown = (action as any).disabledReason;
      if (declaredReason !== undefined) {
        collapsed.disabledReason = pickLocalized(declaredReason, language);
        if (collapsed.disabledReason !== declaredReason) changed = true;
      }

      // The confirm dialog's dismiss label is an `I18nLabel` too, collapsed
      // the same way; unlike the reason it reaches the runner, which has no
      // language to collapse a map with.
      const declaredCancel: unknown = (action as any).cancelText;
      if (declaredCancel !== undefined) {
        collapsed.cancelText = pickLocalized(declaredCancel, language);
        if (collapsed.cancelText !== declaredCancel) changed = true;
      }

      // No name, no translation key: the literals are the answer. They are
      // still normalized (map to string, last-resort placeholder applied) so
      // every caller reads one shape.
      if (!name) {
        return (changed ? collapsed : action) as T;
      }

      // The key object: the action's declared `objectName`, else the host the
      // caller passes (objectui#11439). An action declared on `sales_order`
      // drawn where the caller knows no object still reads `sales_order`'s
      // `_actions` node, never `globalActions`.
      const declared: unknown = action.objectName;
      const keyObject = (typeof declared === 'string' && declared) || objectName;

      const out: Record<string, any> = {
        ...collapsed,
        label: actionLabel(keyObject, name, displayLabel),
      };
      if ((action as any).confirmText !== undefined) {
        out.confirmText = resolveCopy(collapsed.confirmText, (fallback) => actionConfirm(keyObject, name, fallback));
      }
      if ((action as any).successMessage !== undefined) {
        out.successMessage = resolveCopy(collapsed.successMessage, (fallback) => actionSuccess(keyObject, name, fallback));
      }
      if (declaredReason !== undefined) {
        out.disabledReason = actionDisabledReason(keyObject, name, collapsed.disabledReason);
      }
      if (declaredCancel !== undefined) {
        out.cancelText = actionCancelText(keyObject, name, collapsed.cancelText || undefined);
      }
      // The map is an authored bag (outcome → copy), so the one "is this a
      // real bag?" predicate in this package answers whether to read it.
      const authoredOutcomes: unknown = action.outcomeMessages;
      if (isConfigBag(authoredOutcomes)) {
        // Each entry is a `template` slot like `successMessage`
        // (objectstack#27948, ruling A): an envelope keeps its shape and has
        // its `source` offered to the bundle, never collapsed as a locale map.
        const outcomeMessages: Record<string, unknown> = {};
        for (const [outcome, copy] of Object.entries(authoredOutcomes)) {
          const text = resolveCopy(
            collapseCopy(copy, language),
            (fallback) => actionOutcome(keyObject, name, outcome, fallback),
          );
          if (text !== undefined) outcomeMessages[outcome] = text;
        }
        out.outcomeMessages = outcomeMessages;
      }
      // The dialog's declared notices (`ActionSchema.notices`): each notice's
      // `title` / `body` reads the bundle at its notice name first, then the
      // authored `I18nLabel` collapsed to the active language. The confirm
      // dialog draws them as the runner hands them on, so they are resolved
      // here, where `confirmText` is.
      const authoredNotices: unknown = action.notices;
      if (isConfigBag(authoredNotices)) {
        out.notices = localizeActionNotices(
          authoredNotices,
          (notice, attr, fallback) => actionNoticeText(keyObject, name, notice, attr, fallback),
          language,
        );
      }
      return out as T;
    }) as ActionTextLocalizer;
  }, [actionLabel, actionConfirm, actionSuccess, actionOutcome, actionDisabledReason, actionCancelText, actionNoticeText, language]);
}
