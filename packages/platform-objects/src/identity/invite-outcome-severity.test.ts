// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #40960 (ruling B, record 7636978050) — the invite actions' first use of
// `ActionSchema.outcomeSeverity`: an invitation created on a server that
// delivers no mail (`link_only`) is a warning toast, not a green success, on
// the four `invite_user` mirrors and on `resend_invitation`; `sent` is left
// out and stays success. Read off the PARSED objects, so the declaration is
// one the spec accepts.

import { describe, expect, it } from 'vitest';
import { SysInvitation } from './sys-invitation.object.js';
import { SysMember } from './sys-member.object.js';
import { SysOrganization } from './sys-organization.object.js';
import { SysUser } from './sys-user.object.js';

type ActionLike = { name: string; outcomeMessages?: Record<string, unknown>; outcomeSeverity?: Record<string, string> };
const action = (object: { actions?: unknown }, name: string): ActionLike => {
  const found = (object.actions as ActionLike[] | undefined)?.find((a) => a.name === name);
  expect(found, name).toBeDefined();
  return found!;
};

describe('#40960 — invite outcomes carry their toast tone', () => {
  it.each([
    ['sys_user.invite_user', () => action(SysUser, 'invite_user')],
    ['sys_member.invite_user', () => action(SysMember, 'invite_user')],
    ['sys_organization.invite_user', () => action(SysOrganization, 'invite_user')],
    ['sys_invitation.invite_user', () => action(SysInvitation, 'invite_user')],
    ['sys_invitation.resend_invitation', () => action(SysInvitation, 'resend_invitation')],
  ])('%s: `link_only` is a warning, `sent` stays success, each tone beside a sentence', (_label, pick) => {
    const a = pick();
    expect(a.outcomeSeverity).toEqual({ link_only: 'warning' });
    for (const outcome of Object.keys(a.outcomeSeverity!)) expect(a.outcomeMessages).toHaveProperty(outcome);
  });
});
