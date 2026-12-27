// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An active `sys_webhook` record with no trigger is refused at the record door.
 *
 * Such a row never sends anything: the auto-enqueuer drops it with a warning
 * only the server log shows (rule `webhook/without-triggers`), while Setup
 * lists it as active. The rule is `active_webhook_has_trigger` on
 * {@link SysWebhook}; it judges only the writes that make the shape (an insert,
 * switching a webhook on, clearing the triggers of an active one), so a row
 * stored before the rule existed can still be read, repaired, switched off,
 * deleted and edited on another key, and the boot's secret migration still
 * updates it.
 *
 * Run against a REAL {@link ObjectQL} engine over a real SQLite driver: the
 * claim is about what the engine's own validation pass refuses on each write
 * path, which a fake engine would answer by construction. Rows "stored before
 * the rule" are written through the driver, below the engine, as an older
 * release left them, the older text forms of `triggers` included.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import type { CryptoContext, CryptoHandle, ICryptoProvider } from '@objectstack/spec/contracts';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import { SysWebhook } from './sys-webhook.object.js';
import { migrateLegacyWebhookSecrets } from './migrate-webhook-secrets.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { isSystem: true, positions: [] as string[], permissions: [] as string[], tenantId: DEFAULT_ORGANIZATION_ID };
const RULE = 'active_webhook_has_trigger';

const ruleMessage = (SysWebhook.validations as unknown as Array<{ name: string; message: string }>)
  .find((r) => r.name === RULE)!.message;

const drivers: SqlDriver[] = [];
afterEach(async () => {
  while (drivers.length) await drivers.pop()!.disconnect();
});

/** A reversible cipher, so the engine's encrypted signing-secret column runs for real. */
function testCrypto(): ICryptoProvider {
  let n = 0;
  return {
    async encrypt(plain: string, _ctx: CryptoContext): Promise<CryptoHandle> {
      n += 1;
      return { id: `sec_${n}`, kmsKeyId: 'local', alg: 'test-b64', version: 1, ciphertext: Buffer.from(plain, 'utf8').toString('base64') };
    },
    async decrypt(handle: CryptoHandle): Promise<string> { return Buffer.from(handle.ciphertext, 'base64').toString('utf8'); },
    async rotateKey(handle: CryptoHandle): Promise<CryptoHandle> { return { ...handle, version: handle.version + 1 }; },
    digest(plain: string): string { return `d:${plain.length}`; },
    async keyedDigest(plain: string): Promise<string> { return `k:${plain.length}`; },
  };
}


/**
 * The cipher store the encrypted signing-secret column writes into, as the
 * platform declares it: keyed by scope, never by organization, so it carries no
 * tenant column (`systemFields: { tenant: false }`, as `sys_secret` itself).
 */
const sysSecretObject = {
  name: 'sys_secret', label: 'Secret',
  systemFields: { tenant: false },
  fields: {
    namespace: { type: 'text' as const, label: 'Namespace' },
    key: { type: 'text' as const, label: 'Key' },
    kms_key_id: { type: 'text' as const, label: 'KMS' },
    alg: { type: 'text' as const, label: 'Alg' },
    version: { type: 'number' as const, label: 'Version' },
    ciphertext: { type: 'textarea' as const, label: 'Ciphertext' },
  },
};

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  drivers.push(driver);
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(sysSecretObject as any, 'test');
  engine.registry.registerObject(SysWebhook as any, 'test');
  engine.setCryptoProvider(testCrypto());
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);
  return { engine, driver };
}

type Harness = Awaited<ReturnType<typeof boot>>;

let seq = 0;
const base = (extra: Record<string, unknown> = {}) => ({
  name: `hook_${++seq}`,
  object_name: 'order',
  url: 'https://receiver.example/hook',
  method: 'post',
  ...extra,
});

const insert = (h: Harness, row: Record<string, unknown>) =>
  h.engine.insert('sys_webhook', base(row), { context: SYS } as any) as Promise<any>;
const update = (h: Harness, id: string, patch: Record<string, unknown>) =>
  h.engine.update('sys_webhook', { id, ...patch }, { context: SYS } as any) as Promise<any>;

/** A row as an older release stored it: written below the engine, no rule ran. */
async function stored(h: Harness, row: Record<string, unknown>): Promise<string> {
  const id = `wh_${++seq}`;
  await h.driver.create('sys_webhook', {
    id,
    organization_id: DEFAULT_ORGANIZATION_ID,
    ...base(row),
  });
  return id;
}

async function rowOf(h: Harness, id: string): Promise<any | null> {
  const rows = (await h.engine.find('sys_webhook', { where: { id }, context: SYS } satisfies EngineQueryOptions)) as any[];
  return rows[0] ?? null;
}

async function count(h: Harness): Promise<number> {
  return ((await h.engine.find('sys_webhook', { context: SYS } satisfies EngineQueryOptions)) as any[]).length;
}

async function refusalOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the write to be refused, but it succeeded');
}

/** The ADR-0112 envelope an HTTP door answers this throw with: the rule, on the Triggers field. */
function expectTriggerRefusal(err: unknown): void {
  const r = resolveThrownHttpError(err);
  const fields = (r.details?.fields ?? []) as any[];
  expect([r.status, r.code]).toEqual([400, 'VALIDATION_FAILED']);
  expect(fields.map((f) => [f.field, f.code])).toEqual([['triggers', 'rule_violation']]);
  // A rule that faulted would refuse too, as `unevaluable`: this is the rule's own verdict.
  expect(fields[0].constraint?.reason).not.toBe('unevaluable');
  expect(String(fields[0].message).slice(0, ruleMessage.length)).toBe(ruleMessage);
}

describe('sys_webhook: a new active webhook needs a trigger', () => {
  it('refuses an active webhook with no triggers, absent or empty, and stores nothing', async () => {
    const h = await boot();
    expectTriggerRefusal(await refusalOf(() => insert(h, { active: true })));
    expectTriggerRefusal(await refusalOf(() => insert(h, { active: true, triggers: [] })));
    expectTriggerRefusal(await refusalOf(() => insert(h, { active: true, triggers: null })));
    expect(await count(h)).toBe(0);
  });

  it('refuses one that leaves Active to its default, which is on', async () => {
    const h = await boot();
    expectTriggerRefusal(await refusalOf(() => insert(h, {})));
    expect(await count(h)).toBe(0);
  });

  it('control: saves an active webhook with a trigger, and a switched-off one without', async () => {
    const h = await boot();
    const armed = await insert(h, { active: true, triggers: ['create'] });
    const off = await insert(h, { active: false });
    expect((await rowOf(h, armed.id))?.active).toBe(true);
    expect((await rowOf(h, off.id))?.active).toBe(false);
    expect(await count(h)).toBe(2);
  });
});

describe('sys_webhook: the writes that make a webhook active with no trigger', () => {
  it('refuses switching a webhook on that has no trigger, and keeps it off', async () => {
    const h = await boot();
    const { id } = await insert(h, { active: false });
    expectTriggerRefusal(await refusalOf(() => update(h, id, { active: true })));
    expect((await rowOf(h, id))?.active).toBe(false);
  });

  it('control: switching it on with a trigger in the same save is accepted', async () => {
    const h = await boot();
    const { id } = await insert(h, { active: false });
    await update(h, id, { active: true, triggers: ['update'] });
    expect((await rowOf(h, id))?.active).toBe(true);
  });

  it('refuses clearing the triggers of an active webhook, and keeps them', async () => {
    const h = await boot();
    const { id } = await insert(h, { active: true, triggers: ['create', 'update'] });
    expectTriggerRefusal(await refusalOf(() => update(h, id, { triggers: [] })));
    expectTriggerRefusal(await refusalOf(() => update(h, id, { triggers: null })));
    expect((await rowOf(h, id))?.triggers).toEqual(['create', 'update']);
  });

  it('control: clearing the triggers while switching it off is accepted', async () => {
    const h = await boot();
    const { id } = await insert(h, { active: true, triggers: ['create'] });
    await update(h, id, { active: false, triggers: [] });
    expect((await rowOf(h, id))?.active).toBe(false);
  });
});

describe('sys_webhook: a webhook stored active with no trigger before the rule', () => {
  it('is read, edited on another key, repaired, switched off and deleted', async () => {
    const h = await boot();
    const a = await stored(h, { active: true, triggers: null });
    expect((await rowOf(h, a))?.active).toBe(true);
    await update(h, a, { description: 'still being set up' });
    expect((await rowOf(h, a))?.description).toBe('still being set up');
    await update(h, a, { triggers: ['create'] });
    expect((await rowOf(h, a))?.triggers).toEqual(['create']);

    const b = await stored(h, { active: true, triggers: null });
    await update(h, b, { active: false });
    expect((await rowOf(h, b))?.active).toBe(false);

    const c = await stored(h, { active: true, triggers: null });
    await h.engine.delete('sys_webhook', { where: { id: c }, context: SYS } satisfies EngineQueryOptions);
    expect(await rowOf(h, c)).toBeNull();
  });

  it('the boot secret migration still updates it', async () => {
    const h = await boot();
    const id = await stored(h, {
      active: true,
      triggers: null,
      definition_json: JSON.stringify({ secret: 'legacy_signing_secret' }),
    });
    const warnings: unknown[] = [];
    const logger = { warn: (...args: unknown[]) => warnings.push(args), info() {}, debug() {}, error() {} };
    const result = await migrateLegacyWebhookSecrets(h.engine as any, logger as any);
    expect(warnings).toEqual([]);
    expect(result).toEqual({ found: 1, migrated: 1, failed: 0 });
    expect(JSON.parse((await rowOf(h, id))?.definition_json ?? '{}')).not.toHaveProperty('secret');
  });
});

describe('sys_webhook: the older stored text forms of triggers', () => {
  it.each([
    ['comma text', 'create,update'],
    ['one name', 'create'],
    ['JSON text', '["create"]'],
  ])('%s naming a trigger counts as having one: switching it on is accepted', async (_form, text) => {
    const h = await boot();
    const id = await stored(h, { active: false, triggers: text });
    await update(h, id, { active: true });
    expect((await rowOf(h, id))?.active).toBe(true);
  });

  it.each([
    ['empty text', ''],
    ['blank text', '   '],
    ['an empty JSON list', '[]'],
    ['a JSON list of nothing', '[""]'],
    ['commas alone', ' , ,'],
  ])('%s names no trigger: switching it on is refused, and the rule does not fault', async (_form, text) => {
    const h = await boot();
    const id = await stored(h, { active: false, triggers: text });
    expectTriggerRefusal(await refusalOf(() => update(h, id, { active: true })));
    expect((await rowOf(h, id))?.active).toBe(false);
  });
});
