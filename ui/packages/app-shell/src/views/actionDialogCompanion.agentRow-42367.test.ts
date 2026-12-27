/**
 * The ban dialog's companion says when its row is an AI service account
 * (objectstack#42367).
 *
 * `sys_user` holds people and AI service accounts (`principal_kind: 'agent'`).
 * The companion carries `agentRow` on an agent row so the assigned-work panel
 * words the records as the account's, not a person's; a person row carries no
 * flag, so its companion (and its wording) is what it was before.
 */
import { describe, it, expect } from 'vitest';
import { resolveParamDialogCompanion } from './actionDialogCompanion';

describe('the ban companion marks an AI service-account row (objectstack#42367)', () => {
  it('an agent row carries agentRow', async () => {
    expect(await resolveParamDialogCompanion('sys_user', 'ban_user', { id: 'u_bot', principal_kind: 'agent' }))
      .toEqual({ kind: 'user-assigned-work', userId: 'u_bot', agentRow: true });
  });

  it('an agent row keeps the flag on the host chrome beside a declared preflight', async () => {
    const companion = await resolveParamDialogCompanion(
      'sys_user',
      'ban_user',
      { id: 'u_bot', principal_kind: 'agent' },
      { preflight: { read: { url: '/api/v1/x' } } as never, params: [] },
    );
    expect(companion).toMatchObject({
      kind: 'preflight',
      hostChrome: { kind: 'user-assigned-work', userId: 'u_bot', agentRow: true },
    });
  });

  it('CONTROL: a person row, or a row that does not say, carries no flag', async () => {
    expect(await resolveParamDialogCompanion('sys_user', 'ban_user', { id: 'u_lee', principal_kind: 'human' }))
      .toEqual({ kind: 'user-assigned-work', userId: 'u_lee' });
    expect(await resolveParamDialogCompanion('sys_user', 'ban_user', { id: 'u_lee' }))
      .toEqual({ kind: 'user-assigned-work', userId: 'u_lee' });
  });
});
