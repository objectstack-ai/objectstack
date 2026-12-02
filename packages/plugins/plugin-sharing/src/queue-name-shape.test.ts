// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A queue's API name refused in the caller's language (ADR-0142 D1).
 *
 * The report: in a zh-CN Console, Setup's new-queue form put the machine name
 * first under the label 名称, a business user typed 售后工单池 into it, and the
 * create answered `400 VALIDATION_FAILED` with an English sentence built in
 * the `sys_queue` beforeInsert hook.
 *
 * The rule is unchanged — a lowercase letter, then lowercase letters, digits
 * and underscores. What moved is who words the refusal: the declared
 * `queue_name_shape` format rule on `sys_queue`, which the engine renders in
 * the caller's locale from the bundle's `_validations` entry. The hook now
 * steps aside for that shape, so these pins run on a REAL engine (ObjectQL +
 * SqlDriver over in-memory SQLite) with the shipped object, the shipped
 * bundle and the real hook: a hook-only double cannot show which of the two
 * answers, and the hook answering first is exactly the reported defect.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import { SysOrganization } from '@objectstack/platform-objects/identity';
import { SysQueue } from './objects/index.js';
import { SharingTranslations } from './translations/index.js';
import { bindQueueGuards } from './queue-hooks.js';
import { validationFailureDetails } from '@objectstack/types';

const ORG = 'org_qa';
const SYS = { isSystem: true, userId: 'usr_admin' } as const;
const DECLARED = 'support_tier1';

const openEngines: ObjectQL[] = [];
afterEach(async () => {
  while (openEngines.length) {
    try { await openEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

/** A real engine with the shipped `sys_queue`, its bundle and its guards. */
async function boot(): Promise<ObjectQL> {
  const driver = new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
  await driver.connect();
  const engine = new ObjectQL();
  openEngines.push(engine);
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const def of [SysOrganization, SysQueue]) {
    engine.registry.registerObject(def as never, 'plugin-sharing', 'sys');
  }
  await engine.syncSchemas();
  // The bundle as the plugin loads it at kernel:ready.
  const i18n = createMemoryI18n();
  for (const [locale, data] of Object.entries(SharingTranslations)) {
    i18n.loadTranslations(locale, data as Record<string, unknown>);
  }
  engine.setI18nService(i18n as never);
  bindQueueGuards(engine as never, { isDeclaredQueueName: (n: string) => n === DECLARED });
  await engine.insert('sys_organization', { id: ORG, name: 'QA Org', slug: 'qa-org' }, { context: SYS } as never);
  return engine;
}

const asCaller = (locale?: string) => ({ context: { ...SYS, ...(locale ? { locale } : {}) } }) as never;

const create = (engine: ObjectQL, data: Record<string, unknown>, locale?: string) =>
  engine.insert('sys_queue', { organization_id: ORG, ...data }, asCaller(locale));

async function names(engine: ObjectQL): Promise<string[]> {
  const rows = (await engine.find('sys_queue', { where: {}, context: SYS } as never)) as Array<{ name: string }>;
  return rows.map((r) => r.name).sort();
}

/**
 * The `name` entry of a refusal, after its envelope. The engine throws no HTTP
 * status: the door assigns it from `code`. `validationFailureDetails` is the
 * recogniser both dispatcher exits answer `400 VALIDATION_FAILED` with
 * `fields[]` from, so a refusal it recognises is a 400 on the wire.
 */
function nameFinding(err: any): { field: string; code: string; message: string } {
  expect(err).toBeInstanceOf(Error);
  expect(err.code).toBe('VALIDATION_FAILED');
  expect(validationFailureDetails(err)?.code).toBe('VALIDATION_FAILED');
  const finding = (err.fields ?? []).find((f: any) => f.field === 'name');
  expect(finding).toBeDefined();
  return finding;
}

describe('sys_queue: the API name is refused in the caller\'s language (real engine)', () => {
  it('zh-CN: the reported create (售后工单池 in both names) answers in Chinese, and writes nothing', async () => {
    const engine = await boot();
    const err = await create(engine, { label: '售后工单池', name: '售后工单池' }, 'zh-CN').catch((e) => e);
    const finding = nameFinding(err);
    expect(finding.code).toBe('invalid_format');
    expect(finding.message.startsWith('API 名称须以小写字母开头')).toBe(true);
    expect(err.message).toContain('API 名称须以小写字母开头');
    expect(err.message).not.toContain('machine name');
    expect(await names(engine)).toEqual([]);
  });

  it('en: the same create answers in English', async () => {
    const engine = await boot();
    const err = await create(engine, { label: 'After-sales pool', name: 'After Sales' }, 'en').catch((e) => e);
    const finding = nameFinding(err);
    expect(finding.code).toBe('invalid_format');
    expect(finding.message.startsWith('The API name must start with a lowercase letter')).toBe(true);
    expect(await names(engine)).toEqual([]);
  });

  it('an update to a bad name is refused the same way, and the stored name stands', async () => {
    const engine = await boot();
    const row: any = await create(engine, { label: '售后', name: 'after_sales' }, 'zh-CN');
    const err = await engine
      .update('sys_queue', { name: '售后工单池' }, { where: { id: row.id }, ...(asCaller('zh-CN') as object) } as never)
      .catch((e) => e);
    expect(nameFinding(err).message.startsWith('API 名称须以小写字母开头')).toBe(true);
    expect(await names(engine)).toEqual(['after_sales']);
  });

  it('what is accepted is unchanged: a machine name writes, no name is still refused, a declared name is still refused', async () => {
    const engine = await boot();
    await expect(create(engine, { label: '售后工单池', name: 'after_sales' }, 'zh-CN')).resolves.toBeDefined();
    expect(nameFinding(await create(engine, { label: 'No name' }, 'zh-CN').catch((e) => e)).code).toBe('required');
    // The one-namespace half stays the hook's (only the registry knows a declared name).
    expect(nameFinding(await create(engine, { label: 'Tier 1', name: DECLARED }, 'zh-CN').catch((e) => e)).code)
      .toBe('invalid_value');
    expect(await names(engine)).toEqual(['after_sales']);
  });
});

describe('sys_queue: the create form reads the display name first', () => {
  it('declares `label` before `name`', () => {
    expect(Object.keys(SysQueue.fields).slice(0, 2)).toEqual(['label', 'name']);
  });
});
