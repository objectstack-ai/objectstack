// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sandboxed body's query on an ordinary object may not evaluate the body or
 * the content-hash columns of a stored metadata table through a reference
 * field: the data door's refusal (`INVALID_FIELD` / 400), on a read verb and on
 * the condition of a write verb alike, since the rows a write matches answer
 * its condition as a read does.
 *
 * Measured with a REAL `ObjectQL` over a real `SqlDriver`, the shipped
 * definitions of the two stored tables, and hook and action bodies run by the
 * real QuickJS runner through `hookBodyRunnerFactory` /
 * `actionBodyRunnerFactory`, bound as the platform binds them. Each query is
 * put with a text a stored row holds and with one no row holds, and the two
 * answers are compared: a refusal is the same for both.
 *
 * Controls: a condition by the ordinary object's own column, by its id, and by
 * a scalar column of the stored table beneath the lookup run as written.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { actionBodyRunnerFactory, hookBodyRunnerFactory } from './sandbox/body-runner.js';
import { QuickJSScriptRunner } from './sandbox/quickjs-runner.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

import '@objectstack/metadata';

const TEST_PACKAGE_ID = 'objectstack-test';
const NOTE = 'sbrc_note';
const PROBE = 'sbrc_probe';
const SYS_CTX = { isSystem: true, userId: 'usr_system' };
const MEMBER_CTX = { userId: 'usr_member', positions: [], permissions: [], posture: 'MEMBER' };

/** A text the stored view holds, and one no row holds. */
const HELD = 'SBRC-HELD-LABEL';
const ABSENT = 'SBRC-ABSENT';

const text = (name: string) => ({ name, type: 'text' as const, label: name });

/**
 * The body both faces run: one verb of the note's repository, with the
 * condition the caller handed over, answered as `served:<answer>` or as
 * `refused:<code>:<status>`.
 */
const RUN_VERB = `
const asked = ctx.input;
const where = JSON.parse(asked.condition);
const notes = ctx.api.object('${NOTE}');
let answer;
try {
  if (asked.verb === 'update') answer = await notes.update({ title: 'touched' }, { where, multi: true });
  else if (asked.verb === 'update.filter') answer = await notes.update({ title: 'touched' }, { filter: where, multi: true });
  else if (asked.verb === 'updateEach') answer = await notes.updateEach([{ where: { id: 'n1', ...where }, data: { title: 'touched' } }]);
  else if (asked.verb === 'delete') answer = await notes.delete({ where, multi: true });
  else if (asked.verb === 'find') answer = (await notes.find({ where })).length;
  else answer = await notes[asked.verb]({ where });
  answer = 'served:' + JSON.stringify(answer);
} catch (e) {
  answer = 'refused:' + e.code + ':' + e.status;
}
`;

const CAPABILITIES = ['api.read', 'api.write'];
const HOOK = {
    name: 'sbrc_probe_runs_verb', object: PROBE, events: ['beforeInsert'],
    body: { language: 'js', capabilities: CAPABILITIES, source: `${RUN_VERB}ctx.input.answer = answer;` },
};
const ACTION = {
    name: 'run_verb', label: 'Run verb', type: 'script', object: PROBE,
    body: { language: 'js', capabilities: CAPABILITIES, source: `${RUN_VERB}return { answer };` },
};

const OBJECTS = [
    {
        name: NOTE, label: 'Note',
        fields: {
            title: text('title'),
            item: { name: 'item', type: 'lookup' as const, reference: 'sys_metadata', label: 'Item' },
            version: { name: 'version', type: 'lookup' as const, reference: 'sys_metadata_history', label: 'Version' },
        },
    },
    { name: PROBE, label: 'Probe', fields: { verb: text('verb'), condition: text('condition'), answer: text('answer') } },
];

let engine: ObjectQL;
let runAction: (ctx: unknown) => Promise<{ answer: string }>;
let seq = 0;

beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never), true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, ...OBJECTS]) engine.registry.registerObject(o as never, TEST_PACKAGE_ID);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

    const body = JSON.stringify({ name: 'sbrc_view', label: HELD });
    await engine.insert('sys_metadata', {
        id: 'row_view', type: 'view', name: 'sbrc_view', state: 'active', scope: 'platform', package_id: null,
        checksum: 'sha256:sbrc-now', metadata: body,
    }, { context: SYS_CTX } as never);
    await engine.insert('sys_metadata_history', {
        id: 'hist_view', event_seq: 1, type: 'view', name: 'sbrc_view', version: 1, operation_type: 'create',
        checksum: 'sha256:sbrc-now', previous_checksum: 'sha256:sbrc-before', change_note: 'from sha256:sbrc-before',
        recorded_at: new Date().toISOString(), metadata: body,
    }, { context: SYS_CTX } as never);
    await engine.insert(NOTE, [
        { id: 'n1', title: 'about the view', item: 'row_view', version: 'hist_view' },
        { id: 'n2', title: 'about nothing' },
    ], { context: SYS_CTX } as never);

    const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(runner, { ql: engine, appId: 'sbrc_app' }));
    bindHooksToEngine(engine, [HOOK] as never, { packageId: TEST_PACKAGE_ID });
    runAction = actionBodyRunnerFactory(runner, { ql: engine, appId: 'sbrc_app' })(ACTION as never) as typeof runAction;
}, 60_000);

afterAll(async () => {
    vi.restoreAllMocks();
    try { await engine?.destroy(); } catch { /* noop */ }
});

/** What the hook body answered for one verb and condition, on a member's insert of the probe. */
async function viaHook(verb: string, condition: unknown): Promise<string> {
    const id = `p${++seq}`;
    await engine.insert(PROBE, { id, verb, condition: JSON.stringify(condition) }, { context: MEMBER_CTX } as never);
    const row = await engine.findOne(PROBE, { where: { id }, context: SYS_CTX } as never) as { answer: string };
    return row.answer;
}

/** What the action body answered, holding a member's scoped API. */
async function viaAction(verb: string, condition: unknown): Promise<string> {
    const result = await runAction({ api: engine.createContext(MEMBER_CTX as never), params: { verb, condition: JSON.stringify(condition) } });
    return result.answer;
}

const notes = async () => ((await engine.find(NOTE, { fields: ['id', 'title'], context: SYS_CTX } as never)) as Array<{ id: string; title: string }>)
    .map((r) => `${r.id}:${r.title}`).sort();
const SEEDED = ['n1:about the view', 'n2:about nothing'];

/** The conditions that evaluate a body or content-hash column of a stored table beneath a lookup. */
const reaching = (value: string): Array<[string, Record<string, unknown>]> => [
    ['the body of the stored item', { item: { metadata: { $contains: value } } }],
    ['the content hash of the stored item', { item: { checksum: value } }],
    ['the body of the stored version', { version: { metadata: { $contains: value } } }],
    ['the parent hash of the stored version', { version: { previous_checksum: value } }],
    ['a cross-field comparand on the body', { item: { name: { $ne: { $field: 'metadata' } } } }],
];

const VERBS = ['find', 'findOne', 'count', 'update', 'update.filter', 'updateEach', 'delete'];
const FACES: Array<[string, (verb: string, condition: unknown) => Promise<string>]> = [['a hook body', viaHook], ['an action body', viaAction]];

describe('a body\'s query that evaluates a stored metadata table\'s body or content hash through a reference field is refused, on a read and on a write\'s condition alike', () => {
    for (const [face, run] of FACES) {
        for (const verb of VERBS) {
            it(`${face}, \`${verb}\`: the door's INVALID_FIELD / 400 for a held text and an absent one, and no row is written`, async () => {
                const held = reaching(HELD);
                const absent = reaching(ABSENT);
                for (let i = 0; i < held.length; i += 1) {
                    const [label, condition] = held[i] as [string, Record<string, unknown>];
                    const answer = await run(verb, condition);
                    expect(answer, `${label} (held)`).toBe('refused:INVALID_FIELD:400');
                    expect(await run(verb, (absent[i] as [string, Record<string, unknown>])[1]), `${label} (absent)`).toBe(answer);
                }
                expect(await notes()).toEqual(SEEDED);
            });
        }
    }

    it('controls: a condition by the note\'s own column, by its id, and by a scalar column of the stored table runs as written', async () => {
        for (const [, run] of FACES) {
            expect(await run('count', { item: { type: 'view' } })).toBe('served:1');
            expect(await run('find', { title: 'about nothing' })).toBe('served:1');
            expect(await run('findOne', { id: 'n1' })).toContain('served:{');
        }
        expect(await viaHook('update', { item: { type: 'view' } })).toMatch(/^served:/);
        expect(await viaAction('updateEach', {})).toMatch(/^served:/);
        expect(await notes()).toEqual(['n1:touched', 'n2:about nothing']);
        expect(await viaAction('delete', { title: 'about nothing' })).toMatch(/^served:/);
        expect((await notes()).filter((n) => n.startsWith('n2:'))).toEqual([]);
    });
});
