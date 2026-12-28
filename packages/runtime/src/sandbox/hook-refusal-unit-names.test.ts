// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A declared refusal names a unit: `{{ unit | unit }}` in a sentence of
 * `refusals`, for a hook's body, a hook's in-process handler and an action.
 *
 * Driven through the real engine, the real QuickJS runner and the real i18n
 * service. The organization's units are rows of a `sys_unit` the engine serves,
 * behind a middleware that records who reads them and refuses one person, as
 * the security plugin refuses an external member.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { createMemoryI18n } from '@objectstack/core';
import { mapDataError } from '@objectstack/types';
import { actionBodyRunnerFactory, hookBodyRunnerFactory, withInProcessHookTitle } from './body-runner.js';
import { hookRefusalI18nReader } from './hook-refusal-catalogue.js';
import { UNIT_LABEL_CODES_MAX, UNIT_LABEL_READ_LIMIT_MS } from './hook-refusal-unit-names.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const LINE = { name: 'unit_line', fields: { name: { type: 'text' }, unit: { type: 'text' } } };
const UNIT = {
  name: 'sys_unit',
  fields: { code: { type: 'text' }, label: { type: 'text' }, retired: { type: 'boolean' }, organization_id: { type: 'text' } },
};

const REFUSALS = {
  NOT_A_UNIT: {
    message: '{{unit | unit}} is not a unit of this item. Choose one of these: {{units | unit}}.',
    status: 409,
    params: ['unit', 'units'],
    reasons: { line: { message: 'Not {{unit | unit}}.' }, choice: { message: 'Use {{units | unit}}.' } },
  },
  PLAIN: { message: '{{unit}} is not a unit: {{units}}.', params: ['unit', 'units'] },
};
const ZH = {
  NOT_A_UNIT: {
    message: '{{unit | unit}} 不是该物料的单位。请选择：{{units | unit}}。',
    reasons: { line: { message: '不能用{{unit | unit}}。' }, choice: { message: '请用{{units | unit}}。' } },
  },
};

const OWN = ['H87', 'BOX_12', 'OLD_BOX', 'FAR_BOX', 'NO_SUCH'];
/** More codes than one refusal looks up. The last one names a unit of the organization, a standard one follows it. */
const MANY = [...Array.from({ length: UNIT_LABEL_CODES_MAX }, (_, i) => `NO_${i}`), 'BOX_12', 'KGM'];
/** What a body throws, by the row's name. */
const THROWS: Record<string, (unit: unknown) => Record<string, unknown>> = {
  standard: (unit) => ({ code: 'NOT_A_UNIT', params: { unit, units: ['H87', 'KGM'] } }),
  own: (unit) => ({ code: 'NOT_A_UNIT', params: { unit, units: OWN } }),
  reason: () => ({ code: 'NOT_A_UNIT', reason: 'choice', params: { units: OWN } }),
  reasons: (unit) => ({
    code: 'NOT_A_UNIT',
    reasons: [{ reason: 'line', params: { unit } }, { reason: 'choice', params: { units: ['BOX_12'] } }],
    params: { unit: 'BOX_12', units: ['H87'] },
  }),
  many: () => ({ code: 'NOT_A_UNIT', reason: 'choice', params: { units: MANY } }),
  plain: (unit) => ({ code: 'PLAIN', params: { unit, units: 'H87, BOX_12' } }),
};
const BODY = `
  var own = ${JSON.stringify(OWN)};
  var many = ${JSON.stringify(MANY)};
  var throws = { ${Object.entries(THROWS).map(([name, fn]) => `${name}: ${fn.toString().replaceAll('OWN', 'own').replaceAll('MANY', 'many')}`).join(', ')} };
`;

type Path = 'hook body' | 'hook handler' | 'action';
const PATHS: Path[] = ['hook body', 'hook handler', 'action'];

type Caller = Record<string, unknown>;
/** A signed-in member of both organizations, as a request resolves her: with her rights and her memberships. */
const ANN_ANYWHERE: Caller = {
  userId: 'ann', email: 'ann@example.com', tenantId: 'org_a', permissions: [], positions: [],
  org_user_ids: ['ann'], accessible_org_ids: ['org_a', 'org_b'],
};
const ANN: Caller = { ...ANN_ANYWHERE, locale: 'en' };

describe('a declared refusal names its units', () => {
  let engine: ObjectQL | undefined;
  afterEach(async () => {
    await engine?.destroy();
    engine = undefined;
  });

  interface BootOptions {
    runAs?: string;
    /** The hook's own `timeoutMs`. */
    timeoutMs?: number;
    /** Runs in place of the read's first step: refuse it, or keep it waiting. */
    readUnits?: (context: any) => void | Promise<void>;
    /** The zh-CN refusals the app serves; {@link ZH} by default. */
    zh?: typeof ZH;
    hookOnUnits?: true;
  }

  async function boot(path: Path, options: BootOptions = {}) {
    const ql = new ObjectQL();
    engine = ql;
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([LINE, UNIT]);
    ql.registerDriver(driver, true);
    await ql.init();
    ql.registry.registerObject(LINE as any, 'probe');
    ql.registry.registerObject(UNIT as any, 'probe');
    for (const row of [
      { code: 'BOX_12', label: 'Box of 12', organization_id: 'org_a' },
      { code: 'BOX_12', label: 'Their box', organization_id: 'org_b' },
      { code: 'OLD_BOX', label: 'Old box', retired: true, organization_id: 'org_a' },
      { code: 'FAR_BOX', label: 'Far box', organization_id: 'org_b' },
    ]) await ql.insert('sys_unit', row, { context: { isSystem: true } });

    const reads: any[] = [];
    const codesRead: string[][] = [];
    /** Settles with each read of the units, however it ends. */
    const ended: Promise<unknown>[] = [];
    ql.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (op.operation === 'find' && op.object === 'sys_unit') {
        reads.push(op.context);
        codesRead.push(op.ast?.where?.code?.$in ?? []);
        const read = (async () => { await options.readUnits?.(op.context); await next(); })();
        ended.push(read.catch((err: unknown) => err));
        return read;
      }
      return next();
    });

    const i18n = createMemoryI18n();
    i18n.loadTranslations('en', { messages: { standardUnitXBX: 'box', standardUnitH87: 'piece', standardUnitKGM: 'kilogram' } });
    i18n.loadTranslations('zh-CN', {
      messages: { standardUnitXBX: '盒', standardUnitH87: '件' },
      hooks: { unit_check: { refusals: options.zh ?? ZH } },
      globalActions: { unit_check: { refusals: options.zh ?? ZH } },
    });
    const warnings: string[] = [];
    const logger = { debug() {}, info() {}, error() {}, warn: (line: unknown) => { warnings.push(String(line)); } };
    const opts = { ql, appId: 'probe', logger, i18n: hookRefusalI18nReader({ getService: () => i18n as never }) };
    const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
    const hook = {
      name: 'unit_check', object: options.hookOnUnits ? ['unit_line', 'sys_unit'] : 'unit_line',
      events: options.hookOnUnits ? ['beforeInsert', 'beforeFind'] : ['beforeInsert'],
      refusals: REFUSALS, ...(options.runAs ? { runAs: options.runAs } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    };
    const source = `${BODY} throw throws[ctx.input.name || 'own'](ctx.input.unit);`;
    if (path === 'hook body') {
      ql.setDefaultBodyRunner(hookBodyRunnerFactory(runner, opts));
      bindHooksToEngine(ql, [{ ...hook, body: { language: 'js', source } } as any], { packageId: 'probe' });
    } else if (path === 'hook handler') {
      const handler = (ctx: any) => { throw THROWS[ctx.input.name]!(ctx.input.unit); };
      bindHooksToEngine(ql, [{ ...hook, handler } as any], {
        packageId: 'probe',
        wrapHandler: (fn, bound) => withInProcessHookTitle(fn as any, ql, bound as any, opts),
      });
    }
    const action = actionBodyRunnerFactory(runner, opts)({
      name: 'unit_check', type: 'script', refusals: REFUSALS,
      body: { language: 'js', source: `${BODY} throw throws[input.name](input.unit);` },
    } as any)!;

    /** The errors as they were thrown; the wire cuts a sentence of more than 500 characters. */
    const answers: any[] = [];
    const refuse = async (name: string, caller: Caller | undefined = ANN, unit = 'XBX') => {
      const run = path === 'action'
        ? action({ params: { name, unit }, executionContext: caller })
        : ql.insert('unit_line', { name, unit }, { context: caller } as any);
      // Boxed: a thrown promise of the answer, returned bare, would be awaited here and read as the answer.
      const { thrown } = await Promise.resolve(run).then(() => ({ thrown: undefined }), (e: unknown) => ({ thrown: e }));
      answers.push(thrown);
      const { status, body } = mapDataError(thrown, 'unit_line');
      return { status, code: body.declaredCode, said: body.userMessage };
    };
    /** The action, called from host code that names no caller. */
    const callActionUncalled = async (name: string) => {
      const { thrown } = await Promise.resolve(action({ params: { name, unit: 'XBX' } })).then(() => ({ thrown: undefined }), (e: unknown) => ({ thrown: e }));
      return mapDataError(thrown, 'unit_line').body.userMessage;
    };
    return { refuse, callActionUncalled, answers, reads, codesRead, ended, warnings, ql };
  }

  describe.each(PATHS)('%s', (path) => {
    it('names standard units in the reader\'s language, else in English, and reads nothing', async () => {
      const { refuse, reads } = await boot(path);
      expect(await refuse('standard')).toEqual({
        status: 409, code: 'NOT_A_UNIT', said: 'box is not a unit of this item. Choose one of these: piece, kilogram.',
      });
      // No zh-CN name of KGM is served here: its English one.
      expect((await refuse('standard', { ...ANN, locale: 'zh-CN' })).said).toBe('盒 不是该物料的单位。请选择：件, kilogram。');
      expect((await refuse('standard', ANN_ANYWHERE)).said)
        .toBe('box is not a unit of this item. Choose one of these: piece, kilogram.');
      expect(reads).toEqual([]);
    });

    it('names a unit of the reader\'s organization by its label; a retired, another organization\'s or an unknown one stays its code', async () => {
      const { refuse, reads } = await boot(path);
      expect(await refuse('own')).toEqual({
        status: 409, code: 'NOT_A_UNIT',
        said: 'box is not a unit of this item. Choose one of these: piece, Box of 12, OLD_BOX, FAR_BOX, NO_SUCH.',
      });
      expect(reads).toHaveLength(1);
      expect(reads[0]).toMatchObject({ userId: 'ann', tenantId: 'org_a' });
      expect((await refuse('own', { ...ANN, tenantId: 'org_b' })).said)
        .toBe('box is not a unit of this item. Choose one of these: piece, Their box, OLD_BOX, Far box, NO_SUCH.');
    });

    it('names them in one `reason` and in a list of `reasons`, with one read for the whole refusal', async () => {
      const { refuse, reads } = await boot(path);
      expect((await refuse('reason')).said).toBe('Use piece, Box of 12, OLD_BOX, FAR_BOX, NO_SUCH.');
      expect(reads).toHaveLength(1);
      expect((await refuse('reasons', { ...ANN, locale: 'zh-CN' })).said)
        .toBe('不能用盒。\n请用Box of 12。\nBox of 12 不是该物料的单位。请选择：件。');
      expect(reads).toHaveLength(2);
    });

    it('answers the codes, the same status and code, when the reader may not read the units or the read fails', async () => {
      let failure: Error = Object.assign(new Error('not permitted'), { status: 403, code: 'PERMISSION_DENIED' });
      const { refuse, warnings } = await boot(path, { readUnits: () => { throw failure; } });
      const byCode = {
        status: 409, code: 'NOT_A_UNIT',
        said: 'box is not a unit of this item. Choose one of these: piece, BOX_12, OLD_BOX, FAR_BOX, NO_SUCH.',
      };
      expect(await refuse('own')).toEqual(byCode);
      expect(warnings).toEqual([]);
      failure = new Error('the store is gone');
      expect(await refuse('own')).toEqual(byCode);
      expect(warnings).toHaveLength(1);
    });

    it('answers the codes, the same status and code, when the labels do not come in time', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const { refuse, ended, warnings } = await boot(path, { readUnits: () => held.then(() => { throw new Error('the store is gone'); }) });
      const startedAt = performance.now();
      expect(await refuse('own')).toEqual({
        status: 409, code: 'NOT_A_UNIT',
        said: 'box is not a unit of this item. Choose one of these: piece, BOX_12, OLD_BOX, FAR_BOX, NO_SUCH.',
      });
      // Not before the limit: a slow read is given its time.
      expect(performance.now() - startedAt).toBeGreaterThan(UNIT_LABEL_READ_LIMIT_MS * 0.9);
      expect(warnings).toHaveLength(1);
      release();
      await Promise.all(ended);
      // The failure of a read nobody waits for is not reported on top.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(warnings).toHaveLength(1);
    });

    it('looks up a limited number of codes, and prints the others as they are', async () => {
      const { refuse, answers, codesRead } = await boot(path);
      await refuse('many');
      expect(answers[0].userMessage).toBe(`Use ${[...MANY.slice(0, -1), 'kilogram'].join(', ')}.`);
      expect(codesRead).toEqual([MANY.slice(0, UNIT_LABEL_CODES_MAX)]);
    });

    it('says once what there is to say about a sentence it renders again with the labels', async () => {
      const line = { message: '不能用{{unit | uint}}。' };
      const { refuse, warnings } = await boot(path, { zh: { NOT_A_UNIT: { ...ZH.NOT_A_UNIT, reasons: { ...ZH.NOT_A_UNIT.reasons, line } } } });
      expect((await refuse('reasons', { ...ANN, locale: 'zh-CN' })).said).toContain('请用Box of 12。');
      expect(warnings).toHaveLength(1);
    });

    it('answers a sentence without the formatter as before, and reads nothing', async () => {
      const { refuse, reads } = await boot(path);
      expect(await refuse('plain')).toEqual({ status: 400, code: 'PLAIN', said: 'XBX is not a unit: H87, BOX_12.' });
      expect(reads).toEqual([]);
    });
  });

  it.each(['hook body', 'hook handler'] as const)('%s: a hook that runs as the system does not lend its rights to the read', async (path) => {
    const { refuse, reads } = await boot(path, { runAs: 'system' });
    expect((await refuse('own')).said).toContain('Box of 12');
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ userId: 'ann', isSystem: false });
  });

  describe.each(['hook body', 'hook handler'] as const)('%s with its own `timeoutMs`', (path) => {
    const BY_CODE = {
      status: 409, code: 'NOT_A_UNIT',
      said: 'box is not a unit of this item. Choose one of these: piece, BOX_12, OLD_BOX, FAR_BOX, NO_SUCH.',
    };

    it('answers the refusal, not the time-out, when the labels do not come in time', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const { refuse, ended } = await boot(path, { timeoutMs: 400, readUnits: () => held });
      const startedAt = performance.now();
      expect(await refuse('own')).toEqual(BY_CODE);
      expect(performance.now() - startedAt).toBeLessThan(UNIT_LABEL_READ_LIMIT_MS);
      release();
      await Promise.all(ended);
    });

    it('answers the refusal, not the time-out, when the process stands still past both limits', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const { refuse, ended, warnings } = await boot(path, { timeoutMs: 400, readUnits: () => held });
      // Node runs the due timers of one duration together, from the oldest: one
      // that is due before the wait for the labels takes the hook's own with it.
      setTimeout(() => {}, 400);
      await new Promise((resolve) => setTimeout(resolve, 25));
      const startedAt = performance.now();
      setTimeout(() => { while (performance.now() - startedAt < 450); }, 330);
      expect(await refuse('own')).toEqual(BY_CODE);
      expect(performance.now() - startedAt).toBeGreaterThanOrEqual(450);
      expect(warnings).toHaveLength(1);
      release();
      await Promise.all(ended);
    });

    it.each(['hookAnswerBy', 'withUnitNames'])('answers the refusal, not the time-out, after a stall in %s, as the limits are set', async (where) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const { refuse, ended } = await boot(path, { timeoutMs: 400, readUnits: () => held });
      const now = performance.now.bind(performance);
      let stalls = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => {
        if (!new Error().stack!.includes(` ${where} `)) return now();
        stalls += 1;
        const read = now();
        while (now() - read < 30);
        // `withUnitNames` has read the clock before the stall, `hookAnswerBy` after it.
        return where === 'withUnitNames' ? read : now();
      });
      try {
        expect(await refuse('own')).toEqual(BY_CODE);
      } finally {
        clock.mockRestore();
      }
      expect(stalls).toBe(1);
      release();
      await Promise.all(ended);
    });

    it('leaves the write to be rolled back while the read is still under way, and the read ends unheard', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const { refuse, ended, warnings, ql } = await boot(path, { timeoutMs: 400, readUnits: () => held });
      const unhandled: unknown[] = [];
      const onUnhandled = (err: unknown) => { unhandled.push(err); };
      process.on('unhandledRejection', onUnhandled);
      try {
        const answered = await ql.transaction(async (trx: any) => {
          await ql.insert('sys_unit', { code: 'KEPT', label: 'Kept', organization_id: 'org_a' }, { context: { ...trx, isSystem: true } });
          const { thrown } = await ql.insert('unit_line', { name: 'own', unit: 'XBX' }, { context: trx } as any)
            .then(() => ({ thrown: undefined }), (e: unknown) => ({ thrown: e }));
          throw thrown;
        }, ANN as any).then(() => undefined, (e: unknown) => e);
        expect(mapDataError(answered, 'unit_line').body.userMessage).toBe(BY_CODE.said);
        release();
        // The transaction is over, so the engine ends the read outside it.
        await Promise.all(ended);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(unhandled).toEqual([]);
        expect(warnings).toHaveLength(1);
        const asSystem = { context: { isSystem: true } };
        expect(await ql.find('unit_line', asSystem)).toEqual([]);
        expect(await ql.find('sys_unit', { where: { code: 'KEPT' }, ...asSystem })).toEqual([]);
        // The connection is free for the next write, which is refused as ever.
        expect(await refuse('standard')).toMatchObject({ status: 409, code: 'NOT_A_UNIT' });
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });
  });

  it('an action no user called, from host code or for an anonymous request, is told the codes, and nothing is read for it', async () => {
    const { refuse, callActionUncalled, reads } = await boot('action');
    expect(await callActionUncalled('own')).toContain('BOX_12');
    expect((await refuse('own', { tenantId: 'org_a' })).said).toContain('BOX_12');
    expect((await refuse('own', { tenantId: 'org_a', isSystem: true })).said).toContain('BOX_12');
    expect(reads).toEqual([]);
  });

  it('a write no user made is told the codes, and nothing is read for it', async () => {
    const { refuse, reads } = await boot('hook body', { runAs: 'system' });
    expect((await refuse('own', { tenantId: 'org_a', locale: 'en' })).said).toContain('BOX_12');
    expect((await refuse('own', { tenantId: 'org_a', isSystem: true })).said).toContain('BOX_12');
    expect(reads).toEqual([]);
  });

  it('a hook on the units themselves, refusing the read of their labels, ends in the codes', async () => {
    const { refuse } = await boot('hook body', { hookOnUnits: true });
    expect((await refuse('own')).said).toBe('box is not a unit of this item. Choose one of these: piece, BOX_12, OLD_BOX, FAR_BOX, NO_SUCH.');
  });
});
