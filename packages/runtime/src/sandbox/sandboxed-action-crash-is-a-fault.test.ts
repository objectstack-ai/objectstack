// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#17273] A REAL crashing action body, driven from the VM to the wire.
 *
 * `domains/actions-fault-vs-rejection.test.ts` pins the HTTP half of the
 * crash-vs-rejection contract against a synthesised `SandboxError`. This file
 * is the other half, the split `capability-denial-is-a-refusal.test.ts` drew
 * for #4431 (a capability denial is a coded refusal since #26965): it runs a
 * body that genuinely crashes inside QuickJS and proves the error ARRIVES in the shape the classifier is pinned against —
 * then hands that same object, untouched, to the real door.
 *
 * The card this closes was filed on a READING of the source, and read-derived
 * behaviour is not measured behaviour. What the reading predicted, and what
 * this file establishes as fact:
 *
 *  - the runner sets `.innerMessage` to the NATIVE error text for a crash,
 *    which is the very field the `/actions` door read as "the body threw this
 *    deliberately";
 *  - so the door answered `400` with `TypeError: …` as the client-facing
 *    message — the published catalog says `500` for exactly this case.
 *
 * ⛔ The crash is produced by running the body, never by constructing a
 * `SandboxError` by hand: the whole point of the card's warning is that a hand
 * shape can agree with a source reading while the runner does something else.
 */

import { describe, it, expect, vi } from 'vitest';
import { QuickJSScriptRunner, SandboxError } from './quickjs-runner.js';
import type { ScriptRunOptions } from './script-runner.js';
import { HttpDispatcher } from '../http-dispatcher.js';
import { actionsDoorAnswerOf, INTERNAL_ERROR_MESSAGE, mapDataError } from '@objectstack/types';
// Paid during collection, never inside a case's clocked window: the door's
// reach loads this package lazily (`check:test-source-alias`).
import '@objectstack/metadata';

const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000, actionTimeoutMs: 10_000 });
const actionOpts: ScriptRunOptions = { origin: { kind: 'action', name: 'submit_signoff' } };

/** [#46713] What both action doors say of a crash that stored nothing: whose code failed, what was saved, what helps. */
const crashSentence = (stored: boolean) => "Action 'submit_signoff' did not finish: an error in its own code stopped it. "
    + (stored ? 'What it wrote before the error may be stored, so look at the record. ' : 'Nothing it wrote was saved. ')
    + 'Do not send the same call again. Check the record and the parameters it gave: the action may need one that was missing or empty. '
    + 'If nothing is missing, the action itself needs a fix. The error is in the server log.';
const CRASH_SENTENCE = crashSentence(false);

/** The crash from the `isScriptFaultMessage` docblock, run for real. */
async function realCrash(): Promise<SandboxError> {
    const e = await runner
        .runScript(
            { language: 'js', source: 'return ctx.input.title.trim();', capabilities: [] },
            { input: { title: 12345 } },
            actionOpts,
        )
        .then(() => null, (err) => err as SandboxError);
    expect(e, 'expected the body to crash, but the script resolved').toBeInstanceOf(SandboxError);
    return e!;
}

const scriptAction = {
    name: 'submit_signoff',
    objectName: 'crm_invoice',
    type: 'script',
    body: { language: 'js', source: 'return ctx.input.title.trim();', capabilities: [] },
};

/** The real `/actions` door, answering whatever the action dispatch threw. */
async function throughActionsDoor(thrown: unknown) {
    const objectDef = { name: 'crm_invoice', actions: [scriptAction] };
    const ql: any = {
        executeAction: vi.fn(async () => { throw thrown; }),
        getSchema: (n: string) => (n === objectDef.name ? objectDef : undefined),
        registry: { getObject: (n: string) => (n === objectDef.name ? objectDef : undefined), getItem: () => undefined },
        find: vi.fn(async () => [{ id: 'inv_1', status: 'draft' }]),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata: any = {
        load: vi.fn(async () => null),
        listObjects: vi.fn(async () => [objectDef]),
        getObject: vi.fn(async () => objectDef),
    };
    const kernel: any = {
        context: {
            getService: (n: string) =>
                n === 'objectql' || n === 'data' ? ql : n === 'metadata' ? metadata : null,
        },
    };
    const res: any = await new HttpDispatcher(kernel).handleActions(
        '/crm_invoice/submit_signoff/inv_1',
        'POST',
        {},
        { request: {}, environmentId: 'platform', executionContext: { userId: 'u1', systemPermissions: [] } } as any,
    );
    return res.response;
}

describe('[#17273] a body that crashes in QuickJS reaches the door as a crash', () => {
    it('the runner marks a crash with the NATIVE error text in `innerMessage`', async () => {
        const err = await realCrash();

        // The wrapper, for the server log.
        expect(err.message).toContain("action 'submit_signoff' threw:");
        expect(err.message).toContain('TypeError');
        // …and the mark that the `/actions` door read as "deliberate". This is
        // the measurement the card asked for: the field is SET, and what it
        // holds is a native error name, not a business sentence.
        expect(typeof err.innerMessage).toBe('string');
        expect(err.innerMessage!.startsWith('TypeError')).toBe(true);
        // No status and no code crossed out of the VM for this crash, so the
        // 400 terminal at the bottom of the catch is where it landed.
        expect(err.status).toBeUndefined();
        expect(err.code).toBeUndefined();
    });
});

describe('[#17273] and the door answers it as one', () => {
    it('the real crash gets a 500 saying that the action\'s own code failed, not a 400 carrying its own TypeError text', async () => {
        const err = await realCrash();
        const response = await throughActionsDoor(err);

        // Before this card, byte for byte: status 400, and
        // `error.message === err.innerMessage` — the native text on the wire.
        expect(response.status).toBe(500);
        expect(response.body.error.code).toBe('INTERNAL_ERROR');
        expect(response.body.error.message).toBe(CRASH_SENTENCE);
        // The whole answer: neither the native text nor the wrapper that holds it.
        expect(JSON.stringify(response.body)).not.toContain('TypeError');
        expect(JSON.stringify(response.body)).not.toContain(err.innerMessage!);
        expect(JSON.stringify(response.body)).not.toContain('threw:');
    });

    it('negative control: a body that REJECTS on purpose still answers 400 with its own sentence', async () => {
        // The same runner, the same door, one `throw` apart — the deliberate
        // throw is untouched by the crash terminal.
        const refusal = await runner
            .runScript(
                { language: 'js', source: "throw new Error('Contact has no phone');", capabilities: [] },
                { input: {} },
                actionOpts,
            )
            .then(() => null, (e) => e as SandboxError);
        expect(refusal).toBeInstanceOf(SandboxError);
        expect(refusal!.innerMessage).toBe('Contact has no phone');

        const response = await throughActionsDoor(refusal);
        expect(response.status).toBe(400);
        expect(response.body.error.message).toBe('Contact has no phone');
    });
});

/**
 * [#46713] The mark says "the action's own code": it is on every crash of the
 * body, however the engine reports it, and on nothing a platform call raised.
 */
describe('[#46713] which crashes are the action\'s own', () => {
    type Origin = ScriptRunOptions['origin'];
    async function outcome(source: string, ctx: Record<string, unknown> = {}, origin: Origin = actionOpts.origin!, body: object = {}) {
        const err = await runner
            .runScript({ language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction'], ...body } as never, { input: {}, ...ctx } as never, { origin })
            .then(() => null, (e: unknown) => e);
        expect(err, 'expected the body to fail, but the script resolved').not.toBeNull();
        const { operatorLines, ...wire } = actionsDoorAnswerOf(err, 'crm_invoice');
        return { wire, log: operatorLines.join('\n') };
    }
    const own = { status: 500, code: 'INTERNAL_ERROR', message: CRASH_SENTENCE };
    const ownStored = { ...own, message: crashSentence(true) };
    const bare = { status: 500, code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE };
    const failing = (error: unknown) => ({ api: { object: () => ({ find: async () => { throw error; } }) } });

    it.each([
        ['a call to a method that is not there', "return await ctx.api.findOne('crm_invoice', {});"],
        ['a read off undefined', 'const o = {}; return o.MARKER7741.name;'],
        ['a name that is not declared', 'return MARKER7741;'],
        ['a TypeError thrown by hand, with a status and a sentence of its own', "throw Object.assign(new TypeError('MARKER7741'), { status: 409, code: 'RECORD_LOCKED', userMessage: 'MARKER7741' });"],
        ['a TypeError with no text', 'throw new TypeError();'],
        ['a crash after an await', "await Promise.resolve(); throw new RangeError('MARKER7741');"],
        ['endless recursion', 'function f() { return f() + 1; } return f();'],
    ])('%s', async (_name, source) => {
        const { wire, log } = await outcome(source, { api: {} });
        expect(wire).toEqual(own);
        expect(log).not.toBe('');
    });

    it('a body that runs out of memory', async () => {
        const { wire } = await outcome("const a = []; while (true) { a.push('MARKER7741'.repeat(1000) + a.length); }", {}, actionOpts.origin, { memoryMb: 16 });
        expect(wire).toEqual(own);
    });

    it('control: a record too large for the memory limit, so that the body never starts, is not the action\'s crash', async () => {
        const { wire, log } = await outcome('return 1;', { record: { id: 'r', text: 'MARKER7741'.repeat(4_000_000) } }, actionOpts.origin, { memoryMb: 16 });
        expect(wire).toEqual(bare);
        expect(log).toContain('its memory limit is 16 MB');
    });

    /**
     * What counts as "may be stored": each case asks for one thing outside a
     * transaction of its own, and then crashes. The seam that is asked answers,
     * or refuses, or is not waited for: what was asked for may be stored.
     */
    describe('after which the crash says that something may be stored', () => {
        const CRASH = 'const o = {}; o.MARKER7741.name;';
        const asked: string[] = [];
        const note = (what: string, fail?: boolean) => async () => {
            asked.push(what);
            if (fail) throw Object.assign(new Error('refused'), { code: 'RECORD_LOCKED', status: 409 });
            return { id: 'r' };
        };
        const repository = { insert: note('insert'), update: note('update', true), find: async () => [] };
        const api = {
            object: () => repository,
            beginTransaction: async () => ({ ctx: { object: () => repository }, handle: 'tx', owned: true }),
            commitTransaction: note('commit'),
            rollbackTransaction: note('rollback'),
        };
        const seams = { api, email: { send: note('mail') }, activity: { append: note('timeline') } };
        const capabilities = ['api.read', 'api.write', 'api.transaction', 'email.send', 'activity.append'];
        const crashAfter = async (source: string, over: object = {}) => {
            asked.length = 0;
            const { wire } = await outcome(source, { ...seams, ...over }, actionOpts.origin, { capabilities });
            return { wire, asked: [...asked] };
        };

        it.each([
            ['a write it waited for', `await ctx.api.object('x').insert({}); ${CRASH}`, ['insert']],
            ['a write it did not wait for', `ctx.api.object('x').insert({}); ${CRASH}`, ['insert']],
            ['a write that was refused', `try { await ctx.api.object('x').update({}); } catch (_) {} ${CRASH}`, ['update']],
            ['a committed transaction', `await ctx.api.transaction(async () => { await ctx.api.object('x').insert({}); }); ${CRASH}`, ['insert', 'commit']],
            ['a mail', `await ctx.email.send({ to: 'a@example.com', subject: 's', text: 't' }); ${CRASH}`, ['mail']],
            ['a mail it did not wait for', `ctx.email.send({ to: 'a@example.com', subject: 's', text: 't' }); ${CRASH}`, ['mail']],
            ['a timeline entry', `await ctx.activity.append({ type: 'note', summary: 's' }); ${CRASH}`, ['timeline']],
        ])('%s', async (_name, source, expected) => {
            const got = await crashAfter(source);
            expect(got.asked).toEqual(expected);
            expect(got.wire).toEqual(ownStored);
        });

        it('a write in a transaction of somebody else, which that one commits', async () => {
            const joined = { ...api, beginTransaction: async () => ({ ctx: { object: () => repository }, handle: 'tx', owned: false }) };
            const got = await crashAfter(`return await ctx.api.transaction(async () => { await ctx.api.object('x').insert({}); ${CRASH} });`, { api: joined });
            expect(got).toEqual({ wire: ownStored, asked: ['insert'] });
        });

        it.each([
            ['a read', `await ctx.api.object('x').find({}); ${CRASH}`, []],
            ['a transaction of its own that is rolled back', `return await ctx.api.transaction(async () => { await ctx.api.object('x').insert({}); ${CRASH} });`, ['insert', 'rollback']],
        ])('control: %s: nothing was saved', async (_name, source, expected) => {
            expect(await crashAfter(source)).toEqual({ wire: own, asked: expected });
        });
    });

    it('control: a TypeError a platform call raised is not the action\'s, and stays the bare fault', async () => {
        const { wire, log } = await outcome("return await ctx.api.object('crm_invoice').find({});", failing(new TypeError('MARKER7741')));
        expect(wire).toEqual(bare);
        expect(log).toContain('MARKER7741');
    });

    it.each([
        ['caught and thrown on', "try { return await ctx.api.object('crm_invoice').find({}); } catch (e) { throw e; }"],
        ['met after a write that is stored', "await ctx.api.object('crm_invoice').insert({}); return await ctx.api.object('crm_invoice').find({});"],
        ['met in a transaction', "return await ctx.api.transaction(async () => ctx.api.object('crm_invoice').find({}));"],
    ])('control: nor is one %s', async (_name, source) => {
        const object = () => ({ find: async () => { throw new RangeError('MARKER7741'); }, insert: async () => ({ id: 'r' }) });
        const api = { object, beginTransaction: async () => ({ ctx: { object }, handle: 'tx', owned: true }), commitTransaction: async () => {}, rollbackTransaction: async () => {} };
        const { wire, log } = await outcome(source, { api });
        expect(wire).toEqual(bare);
        expect(log).toContain('RangeError: MARKER7741');
    });

    it('control: a refusal a platform call raised keeps its own answer', async () => {
        const refusal = Object.assign(new Error('Locked.'), { code: 'RECORD_LOCKED', status: 409 });
        const { wire } = await outcome("return await ctx.api.object('crm_invoice').find({});", failing(refusal));
        expect(wire).toMatchObject({ status: 409, code: 'RECORD_LOCKED', message: 'Locked.' });
    });

    it('control: a hook and a job that crash are not an action, and get no such sentence', async () => {
        for (const kind of ['hook', 'job'] as const) {
            expect((await outcome('const o = {}; return o.MARKER7741.name;', {}, { kind, name: 'submit_signoff' })).wire).toEqual(bare);
        }
    });
});

describe('an action body that does not compile answers naming the action and the compile error', () => {
    /** The body from the scenario run the fix answers, byte for byte. */
    const CARD_BODY = 'const input = ctx.input || {}; return 1;';

    async function compileFailure(source: string): Promise<SandboxError> {
        const e = await runner
            .runScript({ language: 'js', source, capabilities: [] }, { input: {} }, actionOpts)
            .then(() => null, (err) => err as SandboxError);
        expect(e, 'expected the body to fail, but the script resolved').toBeInstanceOf(SandboxError);
        return e!;
    }

    it('the runner names the action and the compiler, declares 500, and is no crash', async () => {
        const err = await compileFailure(CARD_BODY);
        expect(err.message).toBe("action 'submit_signoff' does not compile: SyntaxError: invalid redefinition of parameter name");
        expect(err.status).toBe(500);
        expect(err.code).toBeUndefined();
        expect(err.innerMessage).toContain("Action 'submit_signoff' cannot run: its body does not compile");
        expect(err.innerMessage).toContain('SyntaxError: invalid redefinition of parameter name');
    });

    it('the /actions door answers 500 INTERNAL_ERROR with that sentence, never the bare "Internal server error"', async () => {
        const err = await compileFailure(CARD_BODY);
        const response = await throughActionsDoor(err);
        expect(response.status).toBe(500);
        expect(response.body.error.code).toBe('INTERNAL_ERROR');
        expect(response.body.error.message).not.toBe('Internal server error');
        expect(response.body.error.message).toContain("Action 'submit_signoff' cannot run");
        expect(response.body.error.message).toContain('invalid redefinition of parameter name');
    });

    it('control: a body that throws a SyntaxError while RUNNING is still a crash, answered as one', async () => {
        const err = await compileFailure("JSON.parse('{'); return 1;");
        expect(err.message).toContain("action 'submit_signoff' threw:");
        const response = await throughActionsDoor(err);
        expect(response.status).toBe(500);
        expect(response.body.error.message).toBe(CRASH_SENTENCE);
        expect(JSON.stringify(response.body)).not.toContain('SyntaxError');
    });
});

/**
 * An action body that runs out of time answers a sentence naming the action and
 * the limit it hit, at `500 ACTION_TIMED_OUT`; a crash answers
 * its own sentence at `INTERNAL_ERROR`; a hook's or a job's timeout is unchanged.
 *
 * Both doors are measured on a REAL timeout, produced by running the body: the
 * `/actions` HTTP door through the real dispatcher, and the MCP `run_action`
 * tool through the one reader it renders a throw with (`actionsDoorAnswerOf`,
 * whose envelope `@objectstack/mcp`'s `mcp-coded-refusal.test.ts` pins on the
 * tool itself). The `/data` door is measured through its classifier
 * (`mapDataError`).
 */
describe('an action body that times out answers naming the action and its limit', () => {
    const CPU_SENTENCE = "Action 'submit_signoff' timed out: it exceeded its 50 ms time limit and was stopped. Nothing it wrote was saved.";
    const WALL_SENTENCE =
        "Action 'submit_signoff' timed out: it exceeded its 300 ms time limit while waiting on platform calls, and was stopped. Nothing it wrote was saved.";

    /** A body that burns its 50 ms CPU budget. */
    async function cpuTimeout(opts: ScriptRunOptions = actionOpts): Promise<SandboxError> {
        const e = await runner
            .runScript({ language: 'js', source: 'while (true) {}', capabilities: [], timeoutMs: 50 }, { input: {} }, opts)
            .then(() => null, (err) => err as SandboxError);
        expect(e, 'expected the body to time out, but the script resolved').toBeInstanceOf(SandboxError);
        return e!;
    }

    /** A body stuck on a promise that never settles, cut at a 300 ms wall ceiling. */
    async function wallTimeout(): Promise<SandboxError> {
        const e = await new QuickJSScriptRunner({ actionTimeoutMs: 250, wallCeilingMs: 300 })
            .runScript({ language: 'js', source: 'await new Promise(() => {});', capabilities: [] }, { input: {} }, actionOpts)
            .then(() => null, (err) => err as SandboxError);
        expect(e, 'expected the body to time out, but the script resolved').toBeInstanceOf(SandboxError);
        return e!;
    }

    it('the runner keeps its operator line, and declares 500 with the sentence and the code of a run that saved nothing', async () => {
        const cpu = await cpuTimeout();
        expect(cpu.message).toMatch(/^action 'submit_signoff' exceeded CPU budget of 50ms \(after \d+ pump iterations\)$/);
        expect(cpu.innerMessage).toBe(CPU_SENTENCE);
        expect(cpu.status).toBe(500);
        expect(cpu.code).toBe('ACTION_TIMED_OUT');

        const wall = await wallTimeout();
        expect(wall.message).toMatch(/^action 'submit_signoff' exceeded wall-clock ceiling of 300ms while awaiting host calls/);
        expect(wall.innerMessage).toBe(WALL_SENTENCE);
        expect(wall.status).toBe(500);
        expect(wall.code).toBe('ACTION_TIMED_OUT');
    });

    it('the /actions door and the MCP run_action reader answer 500 ACTION_TIMED_OUT with the same sentence', async () => {
        for (const [produce, sentence] of [[cpuTimeout, CPU_SENTENCE], [wallTimeout, WALL_SENTENCE]] as const) {
            const response = await throughActionsDoor(await produce());
            expect(response.status).toBe(500);
            expect(response.body.error.code).toBe('ACTION_TIMED_OUT');
            expect(response.body.error.message).toBe(sentence);

            const mcp = actionsDoorAnswerOf(await produce(), 'crm_invoice');
            expect({ status: mcp.status, code: mcp.code, message: mcp.message }).toEqual({
                status: response.status,
                code: response.body.error.code,
                message: response.body.error.message,
            });
        }
    });

    it('control: a crash beside it keeps INTERNAL_ERROR, with one sentence on both doors', async () => {
        const response = await throughActionsDoor(await realCrash());
        const mcp = actionsDoorAnswerOf(await realCrash(), 'crm_invoice');
        for (const answer of [
            { status: response.status, code: response.body.error.code, message: response.body.error.message },
            { status: mcp.status, code: mcp.code, message: mcp.message },
        ]) {
            expect(answer).toEqual({ status: 500, code: 'INTERNAL_ERROR', message: CRASH_SENTENCE });
        }
    });

    it('the /data door does not read the action sentence as business text', async () => {
        const door = mapDataError(await cpuTimeout(), 'crm_invoice');
        expect(door.status).toBe(500);
        expect(JSON.stringify(door.body)).not.toContain('submit_signoff');
        expect(door.body.error).toBe(INTERNAL_ERROR_MESSAGE);
    });

    it('control: a hook timeout is unchanged, and the /data door answers it the sanitised fault', async () => {
        const hook = await cpuTimeout({ origin: { kind: 'hook', name: 'guard_invoice' } });
        expect(hook.message).toMatch(/^hook 'guard_invoice' exceeded CPU budget of 50ms/);
        expect(hook.innerMessage).toBeUndefined();
        expect(hook.status).toBeUndefined();
        const door = mapDataError(hook, 'crm_invoice');
        expect(door.status).toBe(500);
        expect(door.body).toEqual({ error: INTERNAL_ERROR_MESSAGE, code: 'INTERNAL_ERROR' });

        const job = await cpuTimeout({ origin: { kind: 'job', name: 'nightly_invoice' } });
        expect(job.message).toMatch(/^job 'nightly_invoice' exceeded CPU budget of 50ms/);
        expect(job.innerMessage).toBeUndefined();
        expect(job.status).toBeUndefined();
    });
});

/**
 * A hook body and a job body that do not compile are reported the way an
 * action's is: the runner names the body's owner and the compiler, and says
 * `does not compile` where a body that ran and threw says `threw`. Both run in
 * the `(ctx)` wrapper (`hookBodyFunctionExpression`); the two bodies are the
 * ones the author-time rules `hook-body-does-not-compile` /
 * `job-body-does-not-compile` pin, so this is also the run-time proof that
 * QuickJS refuses them inside that wrapper. The `/data` door's answer is the
 * sanitised `500 INTERNAL_ERROR` it gave before, byte for byte.
 */
describe('a hook body or a job body that does not compile answers naming it and the compile error', () => {
    /** The two bodies `validate-hook-body-compiles.test.ts` pins: 0 parse diagnostics, refused in the `(ctx)` wrapper. */
    const REDECLARED_CTX = 'const ctx = ctx.input || {}; return 1;';
    const REDECLARED_LOCAL = 'let x = 1; let x = 2;';

    async function failure(source: string, origin: ScriptRunOptions['origin']): Promise<SandboxError> {
        const e = await runner
            .runScript({ language: 'js', source, capabilities: [] }, { input: {} }, { origin })
            .then(() => null, (err) => err as SandboxError);
        expect(e, 'expected the body to fail, but the script resolved').toBeInstanceOf(SandboxError);
        return e!;
    }

    it.each([
        ['hook', 'stamp_owner', REDECLARED_CTX],
        ['hook', 'stamp_owner', REDECLARED_LOCAL],
        ['job', 'nightly_close', REDECLARED_CTX],
        ['job', 'nightly_close', REDECLARED_LOCAL],
    ] as const)('a %s named %s with %j: QuickJS refuses it in the (ctx) wrapper, coded', async (kind, name, source) => {
        const err = await failure(source, { kind, name });
        expect(err.message).toMatch(new RegExp(`^${kind} '${name}' does not compile: SyntaxError: `));
        expect(err.message).not.toContain('threw');
        // The compiler's own text, as before: no door relays a hook's or a job's server-band sentence.
        expect(err.innerMessage).toMatch(/^SyntaxError: /);
        expect(err.status).toBeUndefined();
        expect(err.code).toBeUndefined();

        const door = mapDataError(err, 'crm_invoice');
        expect(door.status).toBe(500);
        expect(door.body).toEqual({ error: INTERNAL_ERROR_MESSAGE, code: 'INTERNAL_ERROR' });
    });

    it('control: a hook body that throws a SyntaxError while RUNNING still reads `threw`', async () => {
        const err = await failure("JSON.parse('{'); return 1;", { kind: 'hook', name: 'stamp_owner' });
        expect(err.message).toContain("hook 'stamp_owner' threw:");
        expect(err.message).not.toContain('does not compile');
        // …and the caller of either is answered alike: the change is the operator's line, not the wire.
        const compiled = await failure(REDECLARED_LOCAL, { kind: 'hook', name: 'stamp_owner' });
        expect(mapDataError(compiled, 'crm_invoice')).toEqual(mapDataError(err, 'crm_invoice'));
    });
});
