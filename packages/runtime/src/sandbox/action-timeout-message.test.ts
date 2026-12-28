// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { actionsDoorAnswerOf } from '@objectstack/types';
import { actionTimeoutMessage } from './action-timeout-message.js';
import { actionBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

/**
 * [#46424] What the person reads when their action ran out of time, on the
 * answer both action doors give (`actionsDoorAnswerOf`), beside what is stored.
 * Which of the two codes a run gets is pinned in `body-commit-past-limit.test.ts`.
 */
const STOCK = { name: 'stock', label: 'Stock', fields: { n: { type: 'number', label: 'N' } } };
const WRITE = `await ctx.api.object('stock').insert({ n: 1 });`;
const IN_TRANSACTION = `await ctx.api.transaction(async () => { ${WRITE} await new Promise(() => {}); });`;
const OUTSIDE = `${WRITE} await new Promise(() => {});`;

describe('an action that ran out of time, through the engine, on a database', () => {
  let engine: ObjectQL | undefined;
  afterEach(async () => { await engine?.destroy(); });

  async function press(source: string, executionContext: object, action: object = { label: 'Post receipt' }) {
    const ql = (engine = new ObjectQL());
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    ql.registerDriver(driver as never, true);
    await ql.init();
    ql.registry.registerObject(STOCK as never);
    await driver.initObjects([STOCK] as never);
    const i18n = createMemoryI18n();
    i18n.loadTranslations('zh-CN', { objects: { stock: { _actions: { post: { label: '过账' } } } } });
    const run = actionBodyRunnerFactory(new QuickJSScriptRunner({ wallCeilingMs: 300 }), { ql, appId: 'stock', i18n: () => i18n } as never)({
      name: 'post', object: STOCK.name, type: 'script', ...action,
      body: { language: 'js', source, capabilities: ['api.write', 'api.transaction'], timeoutMs: 200 },
    } as never)!;
    const error = await run({
      input: {}, session: { isSystem: true }, api: ql.createContext({ isSystem: true } as never),
      executionContext: { isSystem: true, timezone: 'UTC', currency: 'USD', ...executionContext },
    } as never).then(() => undefined, (e: unknown) => e);
    const { status, code, userMessage } = actionsDoorAnswerOf(error, STOCK.name);
    return { status, code, userMessage, rows: (await ql.find(STOCK.name, { context: { isSystem: true } } as never)).length };
  }

  it('stopped with its transaction open: nothing was saved, in the language of the request, with the label', async () => {
    expect(await press(IN_TRANSACTION, { locale: 'zh-CN' })).toEqual({
      status: 500, code: 'ACTION_TIMED_OUT', userMessage: '「过账」用时过长，已被停止。没有保存任何内容，请重试。', rows: 0,
    });
    await engine!.destroy();
    expect(await press(IN_TRANSACTION, { locale: 'en-US' })).toEqual({
      status: 500, code: 'ACTION_TIMED_OUT', userMessage: '“Post receipt” took too long and was stopped. Nothing was saved. Please try again.', rows: 0,
    });
  });

  it('stopped after a write of its own that is stored: the result is not known', async () => {
    expect(await press(OUTSIDE, { locale: 'de' })).toEqual({
      status: 500,
      code: 'ACTION_OUTCOME_UNKNOWN',
      userMessage: 'Die Aktion „Post receipt“ hat zu lange gedauert, und das Ergebnis ist nicht bekannt. Prüfen Sie den Datensatz, bevor Sie es erneut versuchen.',
      rows: 1,
    });
  });

  it('an action with a refusal catalogue answers the same', async () => {
    const answer = await press(IN_TRANSACTION, { locale: 'zh-CN' }, { label: 'Post receipt', refusals: { CLOSED: { message: 'Closed.' } } });
    expect(answer).toMatchObject({ code: 'ACTION_TIMED_OUT', userMessage: '「过账」用时过长，已被停止。没有保存任何内容，请重试。' });
  });

  it('a body that throws the code itself gets no such sentence', async () => {
    const answer = await press(`throw Object.assign(new Error('mine'), { code: 'ACTION_TIMED_OUT', status: 500 });`, { locale: 'en' });
    expect(answer.userMessage).toBeUndefined();
  });
});

describe('the sentence', () => {
  const POST = { name: 'post', object: 'stock', label: 'Post receipt' };
  const say = (caller: object | undefined, action: object = POST) => actionTimeoutMessage('ACTION_TIMED_OUT', action as never, caller);

  it.each(PLATFORM_LOCALE_TAGS)('is written in %s, both of them, with the label and without', (locale) => {
    for (const code of ['ACTION_TIMED_OUT', 'ACTION_OUTCOME_UNKNOWN'] as const) {
      const named = actionTimeoutMessage(code, POST, { locale });
      const unnamed = actionTimeoutMessage(code, { name: 'post', object: 'stock' }, { locale });
      expect(named).toContain('Post receipt');
      expect(unnamed).not.toMatch(/post|undefined/i);
      if (locale !== 'en') {
        expect(named).not.toBe(actionTimeoutMessage(code, POST, { locale: 'en' }));
        expect(unnamed).not.toBe(actionTimeoutMessage(code, { name: 'post' }, { locale: 'en' }));
      }
    }
  });

  it('is in the language of the request, then of the workspace, then in English', () => {
    expect(say({ locale: 'fr-CA', workspaceLocale: 'zh-CN' })).toMatch(/^L’action « Post receipt »/);
    expect(say({ locale: 'xx', workspaceLocale: 'zh-TW' })).toBe('「Post receipt」耗時過長，已被停止。沒有儲存任何內容，請再試一次。');
    expect(say({ locale: 'xx' })).toBe('“Post receipt” took too long and was stopped. Nothing was saved. Please try again.');
    expect(say(undefined)).toBe(say({ locale: 'en' }));
  });

  it('reads a label written per language, and names no action that has no label', () => {
    expect(say({ locale: 'ja' }, { ...POST, label: { en: 'Post receipt', ja: '転記' } })).toMatch(/^「転記」は/);
    expect(say({ locale: 'en' }, { name: 'post' })).toBe('This took too long and was stopped. Nothing was saved. Please try again.');
  });

  it('a translation service that throws leaves the declared label', () => {
    const i18n = Object.assign(() => ({ t: () => { throw new Error('down'); } }), {});
    expect(actionTimeoutMessage('ACTION_TIMED_OUT', POST, { locale: 'en' }, i18n)).toMatch(/^“Post receipt”/);
  });
});
