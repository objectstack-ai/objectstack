// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#48252] The notice of a table a delete could not drop: which table, where
// it is, in the reader's language, and never the driver's text. That the
// uninstall says it is driven in
// `packages/runtime/src/package-uninstall-storage-48252.test.ts`.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { objectStorageLeftNotice, type ObjectStorage } from './protocol-storage-left-notice.js';

const definition = { name: 'own_note', label: 'Note' };
const storage: ObjectStorage = { object: 'own_note', table: 'own_note', datasource: 'own_db' };
const notice = (more: Partial<ObjectStorage> = {}, locale = 'en', err: unknown = new Error('SQLITE_BUSY at /var/secret.db')) =>
  objectStorageLeftNotice('own_note', { storage: { ...storage, ...more }, definition, locales: [locale] }, err);

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { logged.mockRestore(); });

describe('[#48252] objectStorageLeftNotice', () => {
  it('names the table and the datasource, and keeps the driver text for the log', () => {
    const said = notice();
    expect(said).toMatchObject({ rule: 'object-storage-left', severity: 'warning', where: 'object "own_note"' });
    expect(said.message).toContain("table 'own_note' of object 'own_note' was NOT dropped");
    expect(said.message).toContain("datasource 'own_db'");
    expect(said.userMessage).toContain('The data of "Note" was not deleted');
    expect(JSON.stringify(said)).not.toContain('SQLITE_BUSY');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]!.join(' ')).toContain('SQLITE_BUSY at /var/secret.db');
  });

  it.each(PLATFORM_LOCALE_TAGS)('%s: the sentence holds the label, the table and the datasource', (locale) => {
    const { userMessage } = notice({ table: 'note_table' }, locale);
    for (const part of ['Note', 'note_table', 'own_db']) expect(userMessage).toContain(part);
    if (locale !== 'en') expect(userMessage).not.toBe(notice({ table: 'note_table' }).userMessage);
  });

  it('says the main database without a datasource, and both where it is not known', () => {
    expect(notice({ datasource: undefined }, 'zh-CN').userMessage).toContain('位置：主数据库。');
    expect(notice({ placeUnknown: true }, 'zh-CN').userMessage).toContain('位置：数据源“own_db”或主数据库。');
  });

  it('falls back to the object name without a definition or a storage', () => {
    const said = objectStorageLeftNotice('own_note', {}, new Error('x'));
    expect(said.userMessage).toContain('The data of "own_note" was not deleted');
    expect(said.userMessage).toContain('the main database');
  });
});
