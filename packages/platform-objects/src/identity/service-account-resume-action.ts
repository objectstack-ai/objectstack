// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Action } from '@objectstack/spec/ui';

/**
 * [ADR-0151 D6] Resume AI Service Account: the Console's action on the resume
 * door (plugin-auth `service-account-lifecycle.ts`,
 * `POST /api/v1/auth/service-account/resume`, body `{ userId }`), offered on a
 * suspended AI service account's record.
 *
 * Unban User is not offered on that row: `admin/unban-user` refuses every AI
 * service account, because a suspension is lifted only through this door,
 * which first asks that the account still belongs to an organization and that
 * its accountable owner is a member of it whose account is active. Its
 * refusals carry their sentence in the caller's language (`userMessage`), and
 * the Console shows that sentence.
 *
 * `visible` is display only, as on the other AI service account actions: the
 * door judges the caller itself. Its rule is an administrator of the
 * account's organization or a platform administrator, never the accountable
 * owner, so the owner term `create_service_account_key` adds is not added
 * here; `adminVisible` reads the current organization's grades, the closest
 * the record header can read.
 *
 * No `ai` block, as on registration and the key mint: lifting an account's
 * stop is a person's decision, so it stays human-only.
 *
 * @param agentRow     the predicate of an AI service account's row
 * @param adminVisible the predicate of a caller offered the AI service account actions
 */
export function resumeServiceAccountAction(agentRow: string, adminVisible: string): Action {
  return {
    name: 'resume_service_account',
    label: 'Resume AI Service Account',
    icon: 'play-circle',
    variant: 'secondary',
    locations: ['record'],
    type: 'api',
    target: '/api/v1/auth/service-account/resume',
    // A suspended AI service account's row: `banned` is the suspension (the
    // door's "Suspension is the ban"). A null `banned` reads as not banned.
    visible: `${agentRow} && has(record.banned) && record.banned == true && (${adminVisible})`,
    recordIdParam: 'userId',
    confirmText:
      'Resume this AI service account? Its API keys work again at once, with the account\'s own grants. '
      + 'Its accountable owner must still be an active member of its organization.',
    successMessage: 'AI service account resumed',
    refreshAfter: true,
  };
}
