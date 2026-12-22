// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: in-process bootStack boots, no two the same configuration (the plain package, read by the slate, cube-control, mail-control and push-control cases; a declared cube; a package body's cube; email.persist false; the smtp boot that is refused; a direct push block; the relay push boot that is refused), the first paying the file's first-boot cost; slowest CI reading 10.9 s (scheduled full-battery run 41199450735, Test Core shard log) x 1.25, rounded up; read before the three plain boots became one

/**
 * #22301 item 1, the composition gap the stage-2 contract review recorded:
 * for one configuration `bootStack` composes what `objectstack serve`
 * composes (ruling A), and two halves of that were still `serve`'s alone —
 *
 *  - the always-on slate `serve` mounts for EVERY app
 *    (`PLATFORM_ALWAYS_ON_CAPABILITIES`): the handle mounted a slate provider
 *    only where a mounted plugin hard-depended on it;
 *  - the configuration each provider is built from: the handle built every
 *    provider with its own defaults — the analytics service with no cubes, the
 *    email service with no mail configuration.
 *
 * Both now come from the rule `serve` reads (`resolveServedCapabilities` /
 * `resolveCapabilityArgument`, `@objectstack/core`). One pin per half, each
 * with its control; each was turned red by an ablation of exactly the half it
 * pins (recorded in the PR that added this file).
 *
 * The configuration-built cases add `email` to the configuration object, not
 * through `defineStack`: that is the shape `serve`'s reader reads, and this
 * file pins that both boots hand it to the provider — what an author may
 * declare is the stack schema's question, not this file's.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CAPABILITY_PROVIDERS } from '@objectstack/core';
import { composeStacks, defineStack } from '@objectstack/spec';
import { PLATFORM_ALWAYS_ON_CAPABILITIES } from '@objectstack/spec/kernel';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { PrintServicePlugin } from '@objectstack/service-print';
import { bootStack, type VerifyStack } from './harness.js';
import { constructServedProviders } from './required-providers.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';
// Pay the first transform of a dist-resolved dependency the boot reaches by a
// dynamic import at MODULE LOAD, not inside a case's clock
// (`check:test-source-alias`, the source-reach rule).
import '@objectstack/service-automation';

// The print cases read a deployment with no print engine, the one every
// deployment that does not print runs as. Nothing here sets an engine, and an
// engine in the runner's environment is taken away for this file.
const PRINT_ENV = ['OS_PRINT_CHROMIUM_PATH', 'OS_PRINT_BROWSER_ENDPOINT', 'OS_PRINT_CONSOLE_URL'] as const;
const savedPrintEnv = Object.fromEntries(PRINT_ENV.map((key) => [key, process.env[key]]));
for (const key of PRINT_ENV) delete process.env[key];
afterAll(() => {
  for (const key of PRINT_ENV) {
    if (savedPrintEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedPrintEnv[key];
  }
});

const BOOT_TIMEOUT = 120_000;

// The boot's first load, paid during collection rather than in the first
// case's clock (see `boot-warm-up.testkit.ts`). Every boot below uses the
// default options.
await warmUpBoot();

const svcManifest = { id: 'com.example.svc.svc', name: 'SVC Service', namespace: 'svc', version: '1.0.0', type: 'module' };
const appManifest = { id: 'com.example.svc.app', name: 'SVC App', namespace: 'svc', version: '1.0.0', type: 'app' };
const note = {
  name: 'svc_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
  fields: { name: { name: 'name', type: 'text', label: 'Name', required: true } },
};
const ticket = {
  name: 'svc_ticket', label: 'Ticket', pluralLabel: 'Tickets', sharingModel: 'public_read_write',
  fields: { title: { name: 'title', type: 'text', label: 'Title', required: true } },
};
const CUBE = 'svc_note_cube';
const cube = {
  name: CUBE, title: 'Notes', sql: 'svc_note',
  measures: { count: { label: 'Count', type: 'count', sql: '*' } },
  dimensions: { name: { label: 'Name', type: 'string', sql: 'name' } },
};

type Bag = Record<string, unknown>;

/** One package, `extra` at its top level — a fresh object per call (the instance rule keys on identity). */
const onePackage = (extra: Bag = {}): Bag =>
  defineStack({ manifest: appManifest, objects: [ticket, note], ...extra } as never) as unknown as Bag;

/** Two packages through the real producer: `svcExtra` lives only in the service package's body. */
const twoPackages = (svcExtra: Bag): Bag =>
  composeStacks(
    [
      defineStack({ manifest: svcManifest, objects: [note], ...svcExtra } as never),
      defineStack({ manifest: appManifest, objects: [ticket] } as never),
    ],
    { manifest: 'preserve' },
  ) as unknown as Bag;

let stack: VerifyStack | undefined;
afterEach(async () => {
  await stack?.stop();
  stack = undefined;
});

/**
 * The plain one-package boot, booted once for the three cases that boot it: the
 * slate case and the cube control only read the kernel, and the mail control's
 * send leaves a `sys_email` row that only it counts.
 */
let plain: VerifyStack | undefined;
beforeAll(async () => {
  plain = await bootStack(onePackage());
}, BOOT_TIMEOUT);
afterAll(async () => {
  await plain?.stop();
  plain = undefined;
});

/** The registered plugin name each slate token's provider registers under (the table's first identity). */
const SLATE_PROVIDERS = PLATFORM_ALWAYS_ON_CAPABILITIES.flatMap((token) => {
  const spec = CAPABILITY_PROVIDERS[token];
  return spec ? [{ token, name: spec.identities[0]! }] : [];
});

describe('the always-on slate `serve` mounts for every app is mounted', () => {
  it('an app that requires nothing gets every slate provider — and nothing off the slate', async () => {
    // Anti-vacuity: the slate is the spec's, and most of it has a provider row.
    expect(SLATE_PROVIDERS.length).toBeGreaterThanOrEqual(8);
    const config = onePackage();
    expect(config.requires).toBeUndefined();
    const booted = plain!;
    const missing = SLATE_PROVIDERS.filter(({ name }) => !booted.kernel.hasPlugin(name)).map(({ token }) => token);
    expect(missing).toEqual([]);
    // Control: a provider neither declared nor on the slate is not mounted, so
    // the cases above prove the slate, not the whole table.
    expect(booted.kernel.hasPlugin(CAPABILITY_PROVIDERS.approvals!.identities[0]!)).toBe(false);
    expect(booted.kernel.hasPlugin(CAPABILITY_PROVIDERS.realtime!.identities[0]!)).toBe(false);
  }, BOOT_TIMEOUT);
});

/**
 * The community edition prints out of the box: `print` is on the slate, so
 * the print door is mounted on a boot whose app never asked for it, and a
 * deployment with no engine answers a print `503 SERVICE_UNAVAILABLE` — the
 * pair the console's browser-print fallback reads to open the record's print
 * page — never the transport's `404`. The sentence says printing is not set
 * up, not that it is temporarily unavailable.
 */
describe('the print service is composed for every app, with no browser', () => {
  // The name PrintServicePlugin registers, written out: read off the provider
  // row, a row that stopped naming it would also blind the count below.
  const PRINT = 'com.objectstack.service.print';
  const printRequest = { recordId: 'svc_ticket_1', app: 'svc', object: 'svc_ticket', page: 'svc_ticket_print' };

  it('an app that requires nothing: the print door answers 503 SERVICE_UNAVAILABLE with the not-set-up sentence', async () => {
    const booted = plain!;
    expect(booted.kernel.hasPlugin(PRINT)).toBe(true);
    const token = await booted.signIn();
    const answer = await booted.apiAs(token, 'POST', '/print/records', printRequest);
    const body = (await answer.json()) as { error?: { code?: string; message?: string } };
    expect([answer.status, body.error?.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
    expect(body.error?.message).toBe(BUILTIN_OPERATION_MESSAGES.en.print_engine_unconfigured);
  }, BOOT_TIMEOUT);

  it('an app that lists PrintServicePlugin itself gets exactly one: its own, with its options', async () => {
    const config = onePackage();
    const composed = await constructServedProviders({ config, held: [], packageRoot: process.cwd() });
    expect(composed.filter((p) => (p as { name?: string }).name === PRINT)).toHaveLength(1);

    const own = new PrintServicePlugin({ consoleUrl: 'http://127.0.0.1:3000/_console' });
    const withOwn = await constructServedProviders({ config, held: [own], packageRoot: process.cwd() });
    expect(withOwn.filter((p) => (p as { name?: string }).name === PRINT)).toEqual([]);
  });
});

/** The cube names the booted analytics service holds. */
async function cubeNames(s: VerifyStack): Promise<string[]> {
  const analytics = await s.kernel.getServiceAsync<{ cubeRegistry: { names(): string[] } }>('analytics');
  return analytics.cubeRegistry.names();
}

describe('the analytics service is built with the app\'s `analyticsCubes`', () => {
  it('a cube the app declares is registered', async () => {
    stack = await bootStack(onePackage({ analyticsCubes: [cube] }));
    expect(await cubeNames(stack)).toContain(CUBE);
  }, BOOT_TIMEOUT);

  it('a cube a package body declares is registered — the top level carries none', async () => {
    const config = twoPackages({ analyticsCubes: [cube] });
    expect(config.analyticsCubes).toBeUndefined();
    stack = await bootStack(config);
    expect(await cubeNames(stack)).toContain(CUBE);
  }, BOOT_TIMEOUT);

  it('control — an app that declares no cube registers none of this name', async () => {
    expect(await cubeNames(plain!)).not.toContain(CUBE);
  }, BOOT_TIMEOUT);
});

const PROBE_SUBJECT = 'served-composition probe';

/**
 * Send one message through the booted email service and count the `sys_email`
 * rows it left. The sender is passed explicitly, so the count answers ONE
 * question — was `persist` handed to the provider — and not also whether the
 * configured default sender was.
 */
async function probeRowsAfterSend(s: VerifyStack): Promise<number> {
  const email = await s.kernel.getServiceAsync<{ send(input: Record<string, unknown>): Promise<unknown> }>('email');
  await email.send({ from: 'sender@example.com', to: 'probe@example.com', subject: PROBE_SUBJECT, text: 'probe' });
  const engine = await s.kernel.getServiceAsync<{
    find(object: string, query: Record<string, unknown>): Promise<unknown>;
  }>('objectql');
  const found = await engine.find('sys_email', { where: { subject: PROBE_SUBJECT }, context: { isSystem: true } });
  const rows = Array.isArray(found) ? found : ((found as { records?: unknown[] })?.records ?? []);
  return rows.length;
}

describe('the email service is built from the app\'s mail configuration', () => {
  it('`email.persist: false` reaches the provider: a send leaves no `sys_email` row', async () => {
    stack = await bootStack({ ...onePackage(), email: { persist: false } });
    expect(await probeRowsAfterSend(stack)).toBe(0);
  }, BOOT_TIMEOUT);

  it('control — with no mail configuration, the same send leaves one row', async () => {
    expect(await probeRowsAfterSend(plain!)).toBe(1);
  }, BOOT_TIMEOUT);

  it('a mail configuration no transport can deliver through fails the boot, naming the provider and the fix', async () => {
    const saved = process.env.OS_EMAIL_SMTP_HOST;
    delete process.env.OS_EMAIL_SMTP_HOST;
    try {
      await expect(bootStack({ ...onePackage(), email: { provider: 'smtp' } })).rejects.toThrow(
        /EmailServicePlugin[\s\S]*provider='smtp'[\s\S]*OS_EMAIL_SMTP_HOST/,
      );
    } finally {
      if (saved !== undefined) process.env.OS_EMAIL_SMTP_HOST = saved;
    }
  }, BOOT_TIMEOUT);
});

/**
 * The `push` capability: requested, never on the slate. A stack that declares
 * `requires: ['push']` gets `PushServicePlugin`, built from its `push` key by
 * the reader `serve` reads (`resolvePushCapabilityArg`, off the provider
 * module); the relay that an absent key reads as is refused before the kernel
 * boots on a deployment that declared it has no control plane
 * (`OS_CLOUD_URL=off`), because nothing could ever deliver through it there.
 */
describe('the push service is built from the app\'s push configuration', () => {
  const direct = { transport: 'direct', fcm: { projectId: 'example-app', credentialRef: 'SVC_FCM_SERVICE_ACCOUNT' } };

  it('requires push with a direct block mounts PushServicePlugin, and the push service holds the configured vendor', async () => {
    stack = await bootStack(onePackage({ requires: ['push'], push: direct }));
    expect(stack.kernel.hasPlugin(CAPABILITY_PROVIDERS.push!.identities[0]!)).toBe(true);
    const push = await stack.kernel.getServiceAsync<{ vendors(): string[] }>('push');
    expect(push.vendors()).toEqual(['fcm']);
  }, BOOT_TIMEOUT);

  it('control — an app that does not require push mounts no push provider', async () => {
    expect(plain!.kernel.hasPlugin(CAPABILITY_PROVIDERS.push!.identities[0]!)).toBe(false);
  }, BOOT_TIMEOUT);

  it('requires push with no push key under OS_CLOUD_URL=off fails the boot before the kernel starts: the relay it reads as is unreachable', async () => {
    // Refused by the capability's reader while the boot builds the provider's
    // argument (`cannot build it`), not later by the plugin's own init.
    const saved = process.env.OS_CLOUD_URL;
    process.env.OS_CLOUD_URL = 'off';
    try {
      await expect(bootStack(onePackage({ requires: ['push'] }))).rejects.toThrow(
        /this configuration cannot build it: PushServicePlugin: the hosted push relay[\s\S]*declared it has no control plane[\s\S]*transport: 'direct'[\s\S]*stack definition's push key/,
      );
    } finally {
      if (saved === undefined) delete process.env.OS_CLOUD_URL;
      else process.env.OS_CLOUD_URL = saved;
    }
  }, BOOT_TIMEOUT);
});
