// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createMemoryI18n } from '@objectstack/core';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { actionsDoorAnswerOf } from '@objectstack/types';
// Paid during collection: the doors' reach loads this package lazily (`check:test-source-alias`).
import '@objectstack/metadata';
import { executeRegisteredAction } from '../action-execution.js';
import { actionCrashMessage, actionTimeoutMessage } from './action-timeout-message.js';
import { actionBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

/**
 * [#46424] What the person reads when their action ran out of time, on the
 * answer both action doors give (`actionsDoorAnswerOf`), beside what is stored.
 * Which of the two codes a run gets is pinned in `body-commit-past-limit.test.ts`.
 *
 * [#46713] And what they read when the action's own code crashed.
 */
const STOCK = { name: 'stock', label: 'Stock', fields: { n: { type: 'number', label: 'N' } } };
const WRITE = `await ctx.api.object('stock').insert({ n: 1 });`;
const IN_TRANSACTION = `await ctx.api.transaction(async () => { ${WRITE} await new Promise(() => {}); });`;
const OUTSIDE = `${WRITE} await new Promise(() => {});`;

const CRASH = `const o = {}; return o.MARKER7741.name;`;

describe('an action that ran out of time or crashed, through the engine, on a database', () => {
  let engine: ObjectQL | undefined;
  afterEach(async () => { await engine?.destroy(); });

  /**
   * Press `action`, or, `through` one of them, an action whose in-process
   * handler, or an in-process hook on its write, runs it: each stores a row first.
   */
  async function press(source: string, executionContext: object, action: object = { label: 'Post receipt' }, through?: 'handler' | 'hook') {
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
    ql.registerAction(STOCK.name, 'post', run as never);
    const runs = (ctx: any) => ctx.api.object(STOCK.name).execute('post', {});
    ql.registerAction(STOCK.name, 'wraps', async (ctx: any) => {
      await ctx.api.object(STOCK.name).insert({ n: 7 });
      return through === 'hook' ? ctx.api.object(STOCK.name).insert({ n: 8 }) : runs(ctx);
    });
    ql.registerHook('beforeInsert', async (ctx: any) => { if (ctx.input.data?.n === 8 || ctx.input.n === 8) await runs(ctx); }, { object: STOCK.name } as never);
    // As every door runs one.
    const error = await executeRegisteredAction({} as never, ql, STOCK.name, [through === undefined ? 'post' : 'wraps'], {
      input: {}, session: { isSystem: true }, api: ql.createContext({ isSystem: true } as never),
      executionContext: { isSystem: true, timezone: 'UTC', currency: 'USD', ...executionContext },
    }).then(() => undefined, (e: unknown) => e);
    const { operatorLines, ...wire } = actionsDoorAnswerOf(error, STOCK.name);
    // No answer of either door holds a word of what a body crashed on.
    expect(JSON.stringify(wire)).not.toMatch(/MARKER7741|TypeError/);
    const { status, code, userMessage } = wire;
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

  it.each(['handler', 'hook'] as const)('run by a %s that had stored a row: the result is not known, and a crash is not put on the action', async (through) => {
    // The action's own transaction is rolled back; the row of what ran it stays.
    expect(await press(IN_TRANSACTION, { locale: 'en-US' }, undefined, through)).toMatchObject({ status: 500, code: 'ACTION_OUTCOME_UNKNOWN', rows: 1 });
    await engine!.destroy();
    expect(await press(CRASH, { locale: 'en-US' }, undefined, through)).toEqual({ status: 500, code: 'INTERNAL_ERROR', userMessage: undefined, rows: 1 });
  });

  it('an action with a refusal catalogue answers the same', async () => {
    const answer = await press(IN_TRANSACTION, { locale: 'zh-CN' }, { label: 'Post receipt', refusals: { CLOSED: { message: 'Closed.' } } });
    expect(answer).toMatchObject({ code: 'ACTION_TIMED_OUT', userMessage: '「过账」用时过长，已被停止。没有保存任何内容，请重试。' });
  });

  it('[#46713] crashed with nothing of its own stored: nothing was saved, in the language of the request, with the label', async () => {
    const saved = { status: 500, code: 'INTERNAL_ERROR', userMessage: '「过账」未能完成，因为应用出现错误。没有保存任何内容。重试不会有用，请联系管理员。', rows: 0 };
    expect(await press(CRASH, { locale: 'zh-CN' })).toEqual(saved);
    await engine!.destroy();
    expect(await press(`await ctx.api.transaction(async () => { ${WRITE} ${CRASH} });`, { locale: 'zh-CN' })).toEqual(saved);
    await engine!.destroy();
    expect(await press(CRASH, { locale: 'zh-CN' }, { label: 'Post receipt', refusals: { CLOSED: { message: 'Closed.' } } })).toEqual(saved);
    await engine!.destroy();
    expect((await press(CRASH, { locale: 'en-US' })).userMessage).toBe(
      '“Post receipt” could not finish because of an error in the app. Nothing was saved. Trying again will not help. Please tell your administrator.',
    );
  });

  it('[#46713] crashed after a write that is stored, or after its commit: part of its work may have been saved', async () => {
    const part = '“Post receipt” could not finish because of an error in the app, and part of its work may have been saved. Check the record, do not run it again, and tell your administrator.';
    for (const before of [WRITE, `await ctx.api.transaction(async () => { ${WRITE} });`]) {
      expect(await press(`${before} ${CRASH}`, { locale: 'en-US' })).toEqual({ status: 500, code: 'INTERNAL_ERROR', userMessage: part, rows: 1 });
      await engine!.destroy();
    }
  });

  it('[#46713] crashed without waiting for its write: the row is stored a moment later, and the answer does not deny it', async () => {
    const answer = await press(`ctx.api.object('stock').insert({ n: 1 }); ${CRASH}`, { locale: 'en-US' });
    expect(answer.userMessage).toContain('part of its work may have been saved');
  });

  it('[#46713] what a body declares on its crash is not said for it', async () => {
    const answer = await press(`throw Object.assign(new TypeError('MARKER7741'), { status: 409, code: 'RECORD_LOCKED', userMessage: 'MARKER7741' });`, { locale: 'en' });
    expect(answer).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', userMessage: expect.stringContaining('Nothing was saved.') });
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

  it.each(PLATFORM_LOCALE_TAGS)('[#46713] of a crash is written in %s, both of them, with the label and without', (locale) => {
    for (const mayBeStored of [false, true]) {
      const named = actionCrashMessage({ mayBeStored }, POST, { locale });
      const unnamed = actionCrashMessage({ mayBeStored }, { name: 'post', object: 'stock' }, { locale });
      expect(named).toContain('Post receipt');
      expect(unnamed).not.toMatch(/post|undefined/i);
      expect(named).not.toBe(actionCrashMessage({ mayBeStored: !mayBeStored }, POST, { locale }));
      if (locale !== 'en') expect(named).not.toBe(actionCrashMessage({ mayBeStored }, POST, { locale: 'en' }));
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
