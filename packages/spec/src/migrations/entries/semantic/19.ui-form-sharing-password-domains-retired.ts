// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0049 enforce-or-remove (maintainer ruling 2026-12-11: remove both) — the
// D3 entry of the `form-sharing-password-domains-removed` family. The keys are
// registered in RETIRED_KEYS_BY_MAJOR as `ui/SharingConfig:password` and
// `ui/SharingConfig:allowedDomains`.
export const entry: SemanticMigration = {
  id: 'ui-form-sharing-password-domains-retired',
  surface:
    'view.form.sharing.password, view.form.sharing.allowedDomains, form.sharing.password and '
    + 'form.sharing.allowedDomains — removed from a form\'s sharing block',
  replacement:
    'nothing on the form. Delete both keys. A public form is reached by anyone holding its address while '
    + '`enabled` and `allowAnonymous` are true and its `expiresAt` has not passed; set `enabled: false` or an '
    + '`expiresAt` to stop serving it. A record that should sit behind a password is shared through a share '
    + 'link, which takes one',
  reason:
    'ADR-0049: a form\'s public access is its address, its two switches and its expiry. A public form is '
    + 'served to an anonymous caller, so the form doors judge no password, and its visitors carry no email '
    + 'address, so there is no domain to judge. The D2 conversion `form-sharing-password-domains-removed` '
    + 'makes each stored or existing source parse by deleting the two keys and keeps the rest of the '
    + 'sharing block as written. What it cannot decide is whether a form that declared them should stay '
    + 'public at all: that is the author\'s call',
  acceptanceCriteria:
    'No form view and no `form` item declares `sharing.password` or `sharing.allowedDomains`; each is '
    + 'refused at parse with its prescription, and TypeScript rejects it at a `SharingConfig` position. Each '
    + 'form that declared either key is, by the author\'s decision, either still public with no gate beyond '
    + 'its address and expiry, switched off (`enabled: false`), or given an `expiresAt`.',
  conversionIds: ['form-sharing-password-domains-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'forms'] },
};
