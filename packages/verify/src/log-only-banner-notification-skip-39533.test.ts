// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 32 — spawns the real producer once per single-cause fixture: one in-process bootStack boot of the served composition with no mail configuration (the log transport live), read by every case in this file, its first load paid during collection by warmUpBoot; local reading 25.6 s file wall on a shared box (tests 1.4 s, import 24.1 s) x 1.25, rounded up; no CI reading yet

/**
 * The log-only banner on Setup → Email and the notification e-mail channel
 * describe ONE condition, and this file reads both in the same boot so they
 * cannot drift apart.
 *
 * With no mail settings saved, the served composition's `email` service holds
 * the LogTransport: `isConfigured()` answers `false`. That one answer does two
 * things:
 *
 *  - the messaging e-mail channel refuses it (`emailTransportRefusal`,
 *    service-messaging): an e-mail notification is suppressed at fan-out as
 *    `transport_not_configured` and is never handed to the LogTransport, so it
 *    leaves no `sys_email` row;
 *  - plugin-email's live status heads `GET /api/settings/mail` with the
 *    log-only banner (`noMailText`), which must therefore say notification
 *    e-mail is skipped, not logged, and must not list notifications among the
 *    messages recorded in `sys_email`.
 *
 * A change to either half reds this file: a channel that starts handing
 * notifications to the log transport fails the suppression and row cases; a
 * banner that goes back to promising a logged notification fails the banner
 * case. plugin-email's own `live-transport-status.pin.test.ts` keeps the
 * per-language wording check.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from './harness.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';

// Paid at collection: the harness's boot loads this lazily (check:test-source-alias).
import '@objectstack/service-automation';

const BOOT_TIMEOUT = 120_000;

await warmUpBoot();

const appManifest = { id: 'com.example.mailbanner.app', name: 'Mail Banner App', namespace: 'mailbanner', version: '1.0.0', type: 'app' };
const note = {
  name: 'mailbanner_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
  fields: { name: { name: 'name', type: 'text', label: 'Name', required: true } },
};

/** The words the English banner uses for the notification half. */
const SKIPPED_EN = 'Notification e-mail is skipped, not logged';
/** The words the English banner uses for what IS logged. */
const LOGGED_EN = 'Invitations, password resets and test mail are recorded in `sys_email`';

interface Engine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
}
interface EmitResult {
  enqueued: number;
  suppressed?: Array<{ channel: string; reason: string }>;
}
interface Messaging {
  emit(input: Record<string, unknown>): Promise<EmitResult>;
}

let stack: VerifyStack | undefined;
let admin = '';

beforeAll(async () => {
  stack = await bootStack(defineStack({ manifest: appManifest, objects: [note] } as never) as never);
  admin = await stack.signIn();
}, BOOT_TIMEOUT);

afterAll(async () => {
  await stack?.stop();
  stack = undefined;
});

const rowsOf = (found: unknown): Array<Record<string, unknown>> =>
  Array.isArray(found) ? found : ((found as { records?: Array<Record<string, unknown>> })?.records ?? []);

async function sysEmailRows(): Promise<Array<Record<string, unknown>>> {
  const engine = await stack!.kernel.getServiceAsync<Engine>('objectql');
  return rowsOf(await engine.find('sys_email', { context: { isSystem: true } }));
}

/** The banner heading Setup → Email, read through the served settings route. */
async function mailBanner(locale: string): Promise<Record<string, unknown>> {
  const res = await stack!.raw('/api/settings/mail', {
    headers: { authorization: `Bearer ${admin}`, 'accept-language': locale },
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { manifest: { specifiers: Array<Record<string, unknown>> } } };
  const first = body.data.manifest.specifiers[0]!;
  expect(first).toMatchObject({ type: 'info_banner', id: 'live_status' });
  return first;
}

describe('log transport live: the notification channel skips e-mail, and the banner says so', () => {
  it('the boot holds the log transport: the email service answers isConfigured() false', async () => {
    const email = await stack!.kernel.getServiceAsync<{ isConfigured(): boolean }>('email');
    expect(email.isConfigured()).toBe(false);
  }, BOOT_TIMEOUT);

  it('an e-mail notification is suppressed as transport_not_configured and leaves no sys_email row', async () => {
    const before = (await sysEmailRows()).length;
    const messaging = await stack!.kernel.getServiceAsync<Messaging>('messaging');
    const result = await messaging.emit({
      topic: 'mailbanner.check',
      audience: ['usr_mailbanner_1'],
      channels: ['inbox', 'email'],
      payload: { title: 'Banner check', body: 'Is this notification logged?' },
    });
    // The email channel is suppressed with the declared reason …
    expect(result.suppressed).toEqual([{ channel: 'email', reason: 'transport_not_configured' }]);
    // … while the inbox in the same emit still got its row, so the suppression
    // is a judgement about e-mail and not an emit that wrote nothing.
    expect(result.enqueued).toBe(1);
    // And nothing reached the log: no sys_email row for the notification.
    const after = await sysEmailRows();
    expect(after.length).toBe(before);
    expect(after.filter((r) => String(r.subject ?? '').includes('Banner check'))).toEqual([]);
  }, BOOT_TIMEOUT);

  it('control — mail sent straight through the email service IS recorded in sys_email', async () => {
    // Anti-vacuity for the row count above: the same read sees a logged message.
    const email = await stack!.kernel.getServiceAsync<{ send(input: Record<string, unknown>): Promise<unknown> }>('email');
    await email.send({ from: 'sender@example.com', to: 'probe@example.com', subject: 'mailbanner control', text: 'probe' });
    const logged = (await sysEmailRows()).filter((r) => r.subject === 'mailbanner control');
    expect(logged).toHaveLength(1);
  }, BOOT_TIMEOUT);

  it('the banner Setup → Email serves says notification e-mail is skipped, not logged', async () => {
    const banner = await mailBanner('en');
    expect(banner.bannerSeverity).toBe('warning');
    const text = JSON.stringify(banner);
    expect(text).toContain(SKIPPED_EN);
    expect(text).toContain(LOGGED_EN);
    expect(text).not.toMatch(/notifications\)? (is|are) recorded/i);
  }, BOOT_TIMEOUT);
});
