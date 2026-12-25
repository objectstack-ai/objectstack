// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sentences Studio's suggested-audience strip says (ADR-0090 D5/D9), in
 * the designer locale, naming each suggestion's set by `setLabel`. Moved out
 * of the Access pillar unchanged (objectstack#36905) so the permission set's
 * full-screen page draws the same strip with the same words.
 *
 * Grant on a pending Everyone row gives every signed-in user the set at once,
 * so the strip asks first (objectstack#39472 item 6, ruling A; the Studio half,
 * objectstack#41723): the question names the set by its label, the position in
 * the designer's words (every member, never the anchor's machine name or the
 * 「Everyone 岗位」 term, objectstack#34795) and the package, and Cancel grants
 * nothing.
 */

import { createElement } from 'react';
import type { SuggestedBindingsStrings } from '../../components/SuggestedBindingsPanel.js';
import type { SuggestedBinding } from '../../services/suggestedBindingsApi.js';
import { t, tFormat } from '../metadata-admin/i18n.js';
import { NotInForceReason } from '../setup/positions/NotInForceReason.js';

export function accessSuggestionStrings(
  locale: string,
  setLabel: (s: SuggestedBinding) => string,
  /** The package as the page names it: its label where the page reads one, else its id. */
  packageName: string,
): SuggestedBindingsStrings {
  return {
    describe: (s) =>
      tFormat(
        s.anchor === 'guest' ? 'engine.studio.access.suggestPromptGuest' : 'engine.studio.access.suggestPromptEveryone',
        locale,
        { set: setLabel(s) },
      ),
    confirm: t('engine.studio.access.suggestConfirm', locale),
    confirming: t('engine.studio.access.suggestConfirming', locale),
    dismiss: t('engine.studio.access.suggestDismiss', locale),
    confirmedToast: (s) =>
      tFormat('engine.studio.access.suggestConfirmedToast', locale, { set: setLabel(s), anchor: s.anchor }),
    dismissedToast: (s) => tFormat('engine.studio.access.suggestDismissedToast', locale, { set: setLabel(s) }),
    guestUnsupported: t('engine.studio.access.suggestGuestUnsupported', locale),
    acceptedState: (s) => tFormat('engine.studio.access.suggestAcceptedState', locale, { set: setLabel(s) }),
    notInForceState: (s) => tFormat('engine.studio.access.suggestNotInForceState', locale, { set: setLabel(s) }),
    notInForceReason: (s) => createElement(NotInForceReason, { binding: s }),
    dismissedState: (s) => tFormat('engine.studio.access.suggestDismissedState', locale, { set: setLabel(s) }),
    revoke: t('engine.studio.access.suggestRevoke', locale),
    revoking: t('engine.studio.access.suggestRevoking', locale),
    revokedToast: (s) => tFormat('engine.studio.access.suggestRevokedToast', locale, { set: setLabel(s) }),
    reopen: t('engine.studio.access.suggestReopen', locale),
    reopening: t('engine.studio.access.suggestReopening', locale),
    reopenedToast: (s) => tFormat('engine.studio.access.suggestReopenedToast', locale, { set: setLabel(s) }),
    grantConfirm: {
      title: (s) => tFormat('engine.studio.access.suggestGrantConfirmTitle', locale, { set: setLabel(s) }),
      body: (s) =>
        tFormat('engine.studio.access.suggestGrantConfirmBody', locale, { set: setLabel(s), package: packageName }),
      confirm: t('engine.studio.access.suggestGrantConfirmAction', locale),
      cancel: t('engine.studio.cancel', locale),
    },
  };
}
