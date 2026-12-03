// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The translation slots of an action's `notices` (`ActionSchema.notices`), for
 * the extract in `i18n-walk.ts`: one `notices.<notice>.title` and one
 * `notices.<notice>.body` per notice the action declares, relative to the
 * action's translation root (`objects.<object>._actions.<action>` or
 * `globalActions.<action>`) — the address `translateAction` overlays
 * (`spec/system/i18n-action-notices.ts`).
 *
 * Only for an action that opens a dialog before it runs — a declared
 * `confirmText` (the confirm dialog) or a non-empty `params` (the param
 * dialog) — because those are the only dialogs that draw a notice, and the
 * only actions `translateAction` overlays the key onto; any other action gets
 * no slot, so a translation filed there stays dangling, as `cancelText`'s does.
 *
 * Each leaf is optional-not-derived, like `cancelText`: a leaf the author did
 * not write is not seeded, and the caller's `pushOptional` decides what an
 * authored inline locale map contributes.
 */
export function actionNoticeTranslationSlots(action: any): Array<{ path: string[]; value: unknown }> {
  const opensDialog = action?.confirmText != null
    || (Array.isArray(action?.params) && action.params.length > 0);
  const notices = action?.notices;
  if (!opensDialog || !notices || typeof notices !== 'object' || Array.isArray(notices)) return [];
  const slots: Array<{ path: string[]; value: unknown }> = [];
  for (const [name, notice] of Object.entries<any>(notices)) {
    if (!notice || typeof notice !== 'object') continue;
    for (const leaf of ['title', 'body'] as const) {
      if (notice[leaf] !== undefined) slots.push({ path: ['notices', name, leaf], value: notice[leaf] });
    }
  }
  return slots;
}
