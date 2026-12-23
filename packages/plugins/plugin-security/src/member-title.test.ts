// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `sys_member`'s record title names the member's role by its option label in
 * the READER's language, not by the stored value.
 *
 * The title formula read `record.role`, so a membership was titled
 * `李雷 (admin)` in every language while the Role field beside it read 管理员.
 * It now reads `label(record.role)`, which the engine answers from the option
 * labels it pins for the read (`formula-option-labels.ts`,
 * `@objectstack/objectql`): the declared options with the i18n service's bundle
 * laid over them, in the read's own `ExecutionContext.locale`.
 *
 * Through the real engine, the real `sys_user` and `sys_member` definitions and
 * the shipped translation packs, this file asserts:
 *
 *  1. one stored row reads the English label to an `en` reader and the Chinese
 *     label to a `zh-CN` reader, on `findOne`, on a `find` whose projection
 *     names only the title, and through the server's title accessor;
 *  2. a read with no locale (a system or programmatic read) gets the declared
 *     English label, never the stored value;
 *  3. a stored role no option declares is titled by the stored value;
 *  4. a row with no role is titled by its person alone;
 *  5. the title is stored nowhere, so a row written before the change reads the
 *     new title with no migration.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL, servedRecordTitle } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysUser } from '@objectstack/platform-objects';
import { SetupAppTranslations } from '@objectstack/platform-objects/apps';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'sys_member';
const OWNER = 'com.objectstack.test.member-title';
const SYS = { context: { isSystem: true } } as any;
const inLocale = (locale: string) => ({ context: { isSystem: true, locale } }) as any;

describe('sys_member is titled by the person and the role\'s label in the reader\'s language', () => {
  let engine: ObjectQL;
  let driver: SqlDriver;

  const memberWithRole = async (name: string, email: string, role: string): Promise<string> => {
    const user = await engine.insert('sys_user', { name, email }, SYS);
    const row = await engine.insert(OBJECT, { user_id: user.id, organization_id: DEFAULT_ORGANIZATION_ID, role }, SYS);
    return String(row.id);
  };
  const titleOf = async (id: string, options: any) =>
    (await engine.findOne(OBJECT, { where: { id } }, options))!.display_title;

  beforeAll(async () => {
    engine = new ObjectQL();
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(SysUser as any, OWNER);
    engine.registry.registerObject(SysMember as any, OWNER);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    // The packs the platform ships, through the service shape the engine is bridged to.
    const packs = SetupAppTranslations as Record<string, Record<string, unknown>>;
    engine.setI18nService({
      t: (key: string) => key,
      getLocales: () => Object.keys(packs),
      getTranslations: (locale: string) => packs[locale] ?? {},
      getFallbackLocale: () => 'en',
      getDefaultLocale: () => 'en',
    } as any);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('one stored row reads each reader\'s own label: findOne, a projected find and the title accessor', async () => {
    const id = await memberWithRole('李雷', 'li.lei@example.com', 'admin');
    const schema = engine.registry.getObject(OBJECT) as any;
    for (const [locale, title] of [['en', '李雷 (Admin)'], ['zh-CN', '李雷 (管理员)']] as const) {
      const row = await engine.findOne(OBJECT, { where: { id } }, inLocale(locale));
      expect(row!.display_title).toBe(title);
      expect(servedRecordTitle(schema, row)).toBe(title);
      expect(await engine.find(OBJECT, { where: { id }, fields: ['display_title'] }, inLocale(locale)))
        .toEqual([{ display_title: title }]);
      // Only the title is worded for the reader; the column keeps the stored value.
      expect(row!.role).toBe('admin');
    }
  });

  it('a read with no locale gets the declared label, never the stored value', async () => {
    const id = await memberWithRole('Ada Lovelace', 'ada@example.com', 'delegated_admin');
    expect(await titleOf(id, SYS)).toBe('Ada Lovelace (Delegated Admin)');
  });

  it('a stored role no option declares is titled by the stored value; a row with no role by its person alone', async () => {
    // The write door refuses a role outside the closed list, so such a row is
    // one written past it: an import, or a row older than the list.
    const id = await memberWithRole('Grace Hopper', 'grace@example.com', 'member');
    const rows = () => driver.getKnex()(OBJECT).where({ id });
    await rows().update({ role: 'sales_rep' });
    expect(await titleOf(id, inLocale('en'))).toBe('Grace Hopper (sales_rep)');
    expect(await titleOf(id, inLocale('zh-CN'))).toBe('Grace Hopper (sales_rep)');
    await rows().update({ role: null });
    expect(await titleOf(id, inLocale('zh-CN'))).toBe('Grace Hopper');
  });

  it('adds no stored column', async () => {
    expect(Object.keys(await driver.getKnex()(OBJECT).columnInfo())).not.toContain('display_title');
  });
});
