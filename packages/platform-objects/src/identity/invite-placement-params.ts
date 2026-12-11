// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ActionParam } from '@objectstack/spec/ui';

/**
 * The widget hint on the unit param of an `invite_user` mirror. The console's
 * param dialog reads it (`actionParamPlacement.ts` in app-shell) and narrows
 * the picker to the business units the caller may place people into, read
 * from `GET /api/v1/security/my-delegable-scope`.
 */
export const INVITE_PLACEMENT_UNIT_WIDGET = 'delegable-business-unit';

/**
 * The widget hint on the positions param of an `invite_user` mirror: the
 * console offers only the positions the caller may assign, from the same
 * delegable-scope read.
 */
export const INVITE_PLACEMENT_POSITIONS_WIDGET = 'delegable-positions';

/**
 * [ADR-0105 D8] The placement half of Setup's Invite User, on all four mirrors
 * (sys_user, sys_member, sys_invitation, sys_organization): the business unit
 * the invitee lands in and the positions they hold once they accept. The body
 * keys are the ones `invite-member` already takes (`businessUnitId`,
 * `positions`), and the issuance check authorizes them against the issuer's
 * `adminScope`, so a value outside the issuer's scope is refused loudly.
 *
 * Both or neither: the console hides both params when the issuer has nothing
 * to delegate and refuses a half placement before it submits. Inline params,
 * not field-backed, because only sys_invitation carries the two fields and
 * each mirror must read the same.
 */
export const INVITE_PLACEMENT_PARAMS: ActionParam[] = [
  {
    name: 'businessUnitId',
    type: 'lookup',
    reference: 'sys_business_unit',
    widget: INVITE_PLACEMENT_UNIT_WIDGET,
    label: 'Business Unit',
    required: false,
    helpText:
      'Optional. The business unit the person joins when they accept. Pick it together with at least one position. Only units you may place people into are listed.',
  },
  {
    name: 'positions',
    type: 'multiselect',
    widget: INVITE_PLACEMENT_POSITIONS_WIDGET,
    label: 'Positions',
    required: false,
    helpText:
      'Optional. The positions the person holds when they accept. Pick them together with a business unit. Only positions you may assign are listed.',
  },
];

/** The `ai.description` clause naming the two placement params. */
export const INVITE_PLACEMENT_AI_CLAUSE =
  'Optionally place the invitee: businessUnitId (a sys_business_unit id) together with positions (position names), both or neither, only inside what the caller may delegate.';
