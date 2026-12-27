// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Setup's Invite User offers business unit and positions on all four mirrors
// (#39629, ruling 7408624617 item 6 = A; ADR-0105 D8). The invite-member door
// already takes `businessUnitId` + `positions` and authorizes them against the
// issuer's adminScope, so the server is unchanged; this pins that every mirror
// declares the same two optional params, keyed by the body names the door
// reads, and hinted so the console narrows them to the delegable scope.
import { describe, expect, it } from 'vitest';
import { ActionParamSchema } from '@objectstack/spec/ui';
import { SysInvitation } from './sys-invitation.object.js';
import { SysMember } from './sys-member.object.js';
import { SysOrganization } from './sys-organization.object.js';
import { SysUser } from './sys-user.object.js';
import {
  INVITE_PLACEMENT_AI_CLAUSE,
  INVITE_PLACEMENT_PARAMS,
  INVITE_PLACEMENT_POSITIONS_WIDGET,
  INVITE_PLACEMENT_UNIT_WIDGET,
} from './invite-placement-params.js';

interface Param {
  name?: string;
  field?: string;
  type?: string;
  reference?: string;
  widget?: string;
  required?: boolean;
}
interface Action {
  name?: string;
  target?: string;
  params?: Param[];
  ai?: { description?: string };
}

const MIRRORS = { SysUser, SysMember, SysInvitation, SysOrganization } as const;

function inviteUser(object: unknown): Action {
  const found = ((object as { actions?: Action[] }).actions ?? []).find((a) => a.name === 'invite_user');
  expect(found, 'invite_user is declared').toBeDefined();
  return found as Action;
}

describe('invite_user placement params (#39629)', () => {
  it.each(Object.entries(MIRRORS))('%s offers email, role, business unit and positions', (_, object) => {
    const action = inviteUser(object);
    expect(action.target).toBe('/api/v1/auth/organization/invite-member');
    const keys = (action.params ?? []).map((p) => p.name ?? p.field);
    expect(keys).toEqual(['email', 'role', 'businessUnitId', 'positions']);
    const unit = action.params!.find((p) => p.name === 'businessUnitId')!;
    const positions = action.params!.find((p) => p.name === 'positions')!;
    // Optional: an invitation without placement stays the ordinary case.
    expect(unit.required).toBe(false);
    expect(positions.required).toBe(false);
    expect(unit).toMatchObject({ type: 'lookup', reference: 'sys_business_unit', widget: INVITE_PLACEMENT_UNIT_WIDGET });
    expect(positions).toMatchObject({ type: 'multiselect', widget: INVITE_PLACEMENT_POSITIONS_WIDGET });
    // The AI-facing description names the two new params.
    expect(action.ai?.description).toContain('businessUnitId');
    expect(action.ai?.description).toContain('positions');
  });

  // #45315: a unit alone is a placement, so nothing the invite actions say asks
  // for a position with it.
  it('no text on the params or in the AI clause asks for a position with the unit', () => {
    const texts = [INVITE_PLACEMENT_AI_CLAUSE, ...INVITE_PLACEMENT_PARAMS.map((p) => String(p.helpText))];
    for (const text of texts) expect(text).not.toMatch(/both or neither|at least one position/i);
    expect(INVITE_PLACEMENT_AI_CLAUSE).toContain('alone or with positions');
  });

  it('each placement param is a spec-clean action param', () => {
    for (const param of INVITE_PLACEMENT_PARAMS) {
      const parsed = ActionParamSchema.safeParse(param);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });
});
