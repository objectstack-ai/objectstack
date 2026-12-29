/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `apiMethodRefusalMessage` — the one sentence every console write surface
 * shows when an object's API refuses the write it sent
 * (`405 OBJECT_API_METHOD_NOT_ALLOWED`), instead of the server's English
 * sentence for developers. Read through a real i18next instance over the
 * shipped packs, so a missing or wrong pack entry turns these red.
 */

import { describe, it, expect } from 'vitest';
import { createI18n } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';

import { apiMethodRefusalMessage } from './error-message';

/** The refusal as the client SDK throws a `405` from a data write. */
const RAW = "API operation 'create' is not allowed on object 'expense'";
const methodRefusal = (extra: Record<string, unknown> = {}) => Object.assign(new Error(RAW), {
  httpStatus: 405,
  code: 'OBJECT_API_METHOD_NOT_ALLOWED',
  details: { error: RAW, code: 'OBJECT_API_METHOD_NOT_ALLOWED', object: 'expense', allowed: ['get', 'list'] },
  ...extra,
});

const tFor = (language: string) => {
  const i18n = createI18n({
    defaultLanguage: language,
    detectBrowserLanguage: false,
    warnMissingKeys: false,
    resources: { 'zh-CN': builtInLocales['zh-Hans'] as Record<string, unknown> },
  });
  return (key: string, options?: Record<string, unknown>) => String(i18n.t(key, options as never));
};

const LABELS: Record<string, string> = { expense: '报销单' };
const label = (name: string) => LABELS[name] ?? name;

describe('apiMethodRefusalMessage', () => {
  it('zh-CN: names the object and the refused kind of change, not the API sentence', () => {
    const t = tFor('zh-CN');
    expect(apiMethodRefusalMessage(methodRefusal(), t, { change: 'create', object: 'expense', label })).toBe(
      '这里不能新建报销单记录：应用不允许新建报销单记录。如确需新建，请联系管理员。',
    );
    expect(apiMethodRefusalMessage(methodRefusal(), t, { change: 'update', object: 'expense', label })).toBe(
      '这里不能修改报销单记录：应用不允许修改报销单记录。如确需修改，请联系管理员。',
    );
    expect(apiMethodRefusalMessage(methodRefusal(), t, { change: 'delete', object: 'expense', label })).toBe(
      '这里不能删除报销单记录：应用不允许删除报销单记录。如确需删除，请联系管理员。',
    );
  });

  it('en: the same refusal in English, with the hint the app marked for the user after it', () => {
    const t = tFor('en');
    expect(apiMethodRefusalMessage(
      methodRefusal({ userMessage: 'Expenses are filed from the expense form.' }),
      t,
      { change: 'create', object: 'expense' },
    )).toBe(
      'New expense records cannot be created here: the app does not allow creating expense records. '
      + 'Ask your administrator if you need it. Expenses are filed from the expense form.',
    );
  });

  it('link keeps the related list Add sentence', () => {
    expect(apiMethodRefusalMessage(methodRefusal(), tFor('en'), { change: 'link', object: 'expense' })).toBe(
      'Existing expense records cannot be linked here: the app does not allow this kind of change to expense. '
      + 'Ask your administrator if you need it.',
    );
  });

  it('names the object the refusal names over the one the surface wrote', () => {
    expect(apiMethodRefusalMessage(methodRefusal(), tFor('en'), { change: 'update', object: 'task' }))
      .toMatch(/^expense records cannot be changed here/);
    const bare = Object.assign(new Error(RAW), { code: 'OBJECT_API_METHOD_NOT_ALLOWED' });
    expect(apiMethodRefusalMessage(bare, tFor('en'), { change: 'update', object: 'task' }))
      .toMatch(/^task records cannot be changed here/);
  });

  it('reads the code from details when the error itself carries none', () => {
    const wrapped = { message: RAW, details: { code: 'OBJECT_API_METHOD_NOT_ALLOWED', object: 'expense' } };
    expect(apiMethodRefusalMessage(wrapped, tFor('en'), { change: 'delete', object: 'expense' }))
      .toMatch(/^expense records cannot be deleted here/);
  });

  it('answers null for every other refusal, so the surface keeps its own line', () => {
    const t = tFor('en');
    const input = { change: 'create', object: 'expense' } as const;
    expect(apiMethodRefusalMessage(Object.assign(new Error('x'), { httpStatus: 405 }), t, input)).toBeNull();
    expect(apiMethodRefusalMessage(Object.assign(new Error('x'), { httpStatus: 404, code: 'OBJECT_API_DISABLED' }), t, input)).toBeNull();
    expect(apiMethodRefusalMessage(Object.assign(new Error('x'), { httpStatus: 403, code: 'PERMISSION_DENIED' }), t, input)).toBeNull();
    expect(apiMethodRefusalMessage(null, t, input)).toBeNull();
    expect(apiMethodRefusalMessage('boom', t, input)).toBeNull();
  });
});
