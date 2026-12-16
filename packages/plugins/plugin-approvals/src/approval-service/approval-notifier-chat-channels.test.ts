// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41627] Which channels an approval notice asks for. An `approval.requested`
 * notice goes to the inbox, by e-mail, and to every chat channel the messaging
 * service lists as mounted right now (`getChatChannels`, each channel's own
 * `kind: 'chat'`), so the notifier names no vendor. The real composition, a
 * fake chat channel and the slack channel included, is pinned in
 * `approval-requested-slack-dm.integration.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { ApprovalNotifier } from './approval-notifier.js';
import type { ApprovalMessagingSurface } from './options.js';

const NOTICE = {
  payload: { title: 'Approval requested', body: 'A decision is waiting on you.', actionUrl: '/system/approvals' },
  keyedText: { title: { key: 'approval.requested.title' }, body: { key: 'approval.requested.body' } } as any,
};

function harness(surface: Omit<ApprovalMessagingSurface, 'emit'>) {
  const emitted: Array<{ topic: string; channels?: string[] }> = [];
  const warnings: string[] = [];
  const messaging: ApprovalMessagingSurface = {
    ...surface,
    async emit(input) { emitted.push({ topic: input.topic, channels: input.channels }); },
  };
  const notifier = new ApprovalNotifier({
    engine: {} as any,
    logger: { warn: (m: string) => { warnings.push(String(m)); } },
    systemContext: { isSystem: true } as any,
    messaging: () => messaging,
    publicBaseUrl: 'https://app.example.test',
    display: {} as any,
  });
  const send = (topic: string) => notifier.notify({
    topic, audience: ['u_approver'], organizationId: 'org_1', source: { object: 'sys_approval_request', id: 'req_1' }, ...NOTICE,
  });
  return { emitted, warnings, send };
}

describe('approval.requested goes to every mounted chat channel (#41627)', () => {
  it('a chat channel listed: inbox, e-mail and that channel', async () => {
    const t = harness({ getChatChannels: () => ['im_fake'] });
    await t.send('approval.requested');
    expect(t.emitted).toEqual([{ topic: 'approval.requested', channels: ['inbox', 'email', 'im_fake'] }]);
  });

  it('several chat channels listed: each, in the order listed, none repeated', async () => {
    const t = harness({ getChatChannels: () => ['im_a', 'im_b', 'im_a', 'email'] });
    await t.send('approval.requested');
    expect(t.emitted[0].channels).toEqual(['inbox', 'email', 'im_a', 'im_b']);
  });

  it('no chat channel mounted: channels exactly as without one', async () => {
    const t = harness({ getChatChannels: () => [] });
    await t.send('approval.requested');
    expect(t.emitted[0].channels).toEqual(['inbox', 'email']);
  });

  it('a messaging service without the reader: inbox and e-mail only, even when it would answer getChannel', async () => {
    const t = harness({ getChannel: () => ({ id: 'anything' }) });
    await t.send('approval.requested');
    expect(t.emitted[0].channels).toEqual(['inbox', 'email']);
  });

  it('a reader that throws or answers no list: inbox and e-mail, the request still sent', async () => {
    const thrown = harness({ getChatChannels: () => { throw new Error('boom'); } });
    expect(await thrown.send('approval.requested')).toBe(1);
    expect(thrown.emitted[0].channels).toEqual(['inbox', 'email']);
    expect(thrown.warnings).toEqual(['[approvals] chat channel list unreadable; notifying by inbox and e-mail only']);

    const odd = harness({ getChatChannels: () => 'im_fake' as any });
    await odd.send('approval.requested');
    expect(odd.emitted[0].channels).toEqual(['inbox', 'email']);
  });

  it('CONTROL: another e-mailed approval topic is not sent to chat channels', async () => {
    const t = harness({ getChatChannels: () => ['im_fake'] });
    await t.send('approval.reminder');
    expect(t.emitted[0].channels).toEqual(['inbox', 'email']);
  });
});
