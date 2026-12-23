// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Action } from '@objectstack/spec/ui';

/**
 * [ADR-0151 D6] Set Accountable Owner: the Console's action on the set-owner
 * door (plugin-auth `service-account-lifecycle.ts`,
 * `POST /api/v1/auth/service-account/set-owner`, body `{ userId, ownerId }`),
 * offered on an AI service account's record.
 *
 * A suspended account is offered it too: naming a new owner is the step before
 * Resume AI Service Account when the owner has left the organization or is
 * disabled. The door changes the owner only, so a suspended account stays
 * suspended, which the dialog says.
 *
 * `visible` is display only, as on the other AI service account actions: the
 * door judges the caller itself. Its rule is an administrator of the
 * account's organization or a platform administrator, never the accountable
 * owner, so the owner term `create_service_account_key` adds is not added
 * here. A retired account is offered it as well: retiring ends the account's
 * membership and marks nothing on its `sys_user` row, so no predicate on the
 * row can tell it apart, and the door refuses it.
 *
 * The dialog opens on the current owner (`defaultFromRow`), as Set Manager
 * opens on the current manager, so the administrator sees whom a new name
 * replaces: the record page itself does not show the field. An owner who left
 * the organization is a person an organization administrator cannot read, and
 * the picker then opens empty.
 *
 * The picker narrows to whom the door can admit as far as a `sys_user` column
 * says it: a person (an absent `principal_kind` reads as one) who is not
 * banned. Membership of the account's organization is no column of
 * `sys_user`, so the help text states it and the door judges it.
 *
 * The dialog's question rides `description` and ⛔ never `confirmText`: beside
 * `params` that shows two dialogs for one decision.
 *
 * No `ai` block, as on registration, the key mint and the resume: who answers
 * for an account is a person's decision, so it stays human-only.
 *
 * @param agentRow     the predicate of an AI service account's row
 * @param adminVisible the predicate of a caller offered the AI service account actions
 */
export function setServiceAccountOwnerAction(agentRow: string, adminVisible: string): Action {
  return {
    name: 'set_service_account_owner',
    label: 'Set Accountable Owner',
    icon: 'user-check',
    variant: 'secondary',
    locations: ['record'],
    type: 'api',
    target: '/api/v1/auth/service-account/set-owner',
    visible: `${agentRow} && (${adminVisible})`,
    recordIdParam: 'userId',
    description:
      'Name another person as accountable for this AI service account. The account keeps its own permissions '
      + 'and API keys. A suspended account stays suspended until it is resumed.',
    successMessage: 'Accountable owner updated',
    refreshAfter: true,
    params: [
      {
        // Field-backed for the current value; the field's `readonly` is not
        // inherited (see `managerId` on `set_user_manager`). `name` is the
        // body key the door reads.
        name: 'ownerId',
        field: 'accountable_user_id',
        defaultFromRow: true,
        label: 'Accountable Owner',
        required: true,
        helpText: 'A person who is an active member of the account\'s organization. Anyone else is refused.',
        lookupFilters: [
          { field: 'principal_kind', operator: 'ne', value: 'agent', orEmpty: true },
          { field: 'banned', operator: 'ne', value: true, orEmpty: true },
        ],
      },
    ],
  };
}
