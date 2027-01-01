// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46075] Handler source is served to authors: the document functions of
 * `./handler-source-read.ts`, and the walk that keeps its table of places
 * whole. The doors that call them are pinned in
 * `meta-alternate-door-read-gates.test.ts` (`@objectstack/rest`) and in the
 * engine's `stored-metadata-type-read-gate.test.ts` (`@objectstack/objectql`).
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LEDGER_DECLARED_NODE_CONFIG_SCHEMAS, SCHEMALESS_NODE_CONFIG_SCHEMAS } from '@objectstack/spec/automation';
import { getMetadataTypeSchema, listMetadataTypeSchemaTypes } from '@objectstack/spec/kernel';
import {
    carriesHandlerSources,
    FLOW_SCRIPT_STEPS,
    HANDLER_SOURCE_KEY,
    HANDLER_SOURCE_PLACES,
    HANDLER_SOURCE_READ_CAPABILITIES,
    handlerSourceWithheldFrom,
    withheldHandlerSources,
    withoutActionHandlerSource,
    withoutHandlerSources,
    withoutHandlerSourcesOfAnyType,
    withoutObjectHandlerSources,
} from './handler-source-read.js';

const body = (source: string) => ({ language: 'js', source, capabilities: ['api.read'], timeoutMs: 2000, memoryMb: 64 });
const SETTLE = { name: 'settle', label: 'Settle', type: 'script', body: body('return ctx.record.total;') };
const HELP = { name: 'help', label: 'Help', type: 'url', target: '/help' };
const NAMED = { name: 'named', label: 'Named', type: 'script', target: 'registered_handler' };

describe('[#46075] an action without the source of its handler', () => {
    it('drops `body.source` and keeps every other key, the rest of `body` included', () => {
        const served = withoutActionHandlerSource(SETTLE);
        expect(served).toEqual({ ...SETTLE, body: { language: 'js', capabilities: ['api.read'], timeoutMs: 2000, memoryMb: 64 } });
        // The stored action is not touched.
        expect(SETTLE.body.source).toBe('return ctx.record.total;');
    });

    it('returns the same object when there is no source to drop', () => {
        for (const action of [HELP, NAMED, { name: 'empty', body: {} }, { name: 'none', body: null }, null, undefined, 'x', [SETTLE]]) {
            expect(withoutActionHandlerSource(action)).toBe(action);
        }
    });

    it('[#47065] drops `handlerReads` with the source, and where there is no source beside it', () => {
        const handlerReads = { total: 'The answer is a yes or no.' };
        expect(withoutActionHandlerSource({ ...SETTLE, handlerReads })).toEqual(withoutActionHandlerSource(SETTLE));
        expect(withoutActionHandlerSource({ ...NAMED, handlerReads })).toEqual(NAMED);
        // Named as withheld, so a cached read never answers the two bodies with one `ETag`.
        const marked = { ...NAMED, handlerReads };
        expect(withheldHandlerSources('action', marked, withoutActionHandlerSource(marked))).toEqual(['handler-source:named']);
        const object = { name: 'invoice', actions: [marked] };
        expect(withoutObjectHandlerSources(object)).toEqual({ name: 'invoice', actions: [NAMED] });
    });

    it('drops a source that is present and empty: the key is what is served', () => {
        const blank = { name: 'blank', type: 'script', body: { language: 'js', source: '' } };
        expect(withoutActionHandlerSource(blank)).toEqual({ name: 'blank', type: 'script', body: { language: 'js' } });
    });
});

describe('[#46075] an object document without the sources of its actions', () => {
    const INVOICE = { name: 'invoice', fields: { total: { type: 'number' } }, actions: [SETTLE, HELP, NAMED] };

    it('serves each action through the action rule, in place and in order', () => {
        const served = withoutObjectHandlerSources(INVOICE);
        expect(served.actions.map((a: { name: string }) => a.name)).toEqual(['settle', 'help', 'named']);
        expect(served.actions[0]).toEqual(withoutActionHandlerSource(SETTLE));
        expect(served.actions[1]).toBe(HELP);
        expect(served.fields).toBe(INVOICE.fields);
        expect(INVOICE.actions[0]).toBe(SETTLE);
    });

    it('returns the same object when no action carries a source, or there are no actions', () => {
        for (const object of [{ name: 'a', actions: [HELP, NAMED] }, { name: 'b' }, { name: 'c', actions: 'none' }, null]) {
            expect(withoutObjectHandlerSources(object)).toBe(object);
        }
    });
});

describe('[#46075] by type, and what was withheld', () => {
    const INVOICE = { name: 'invoice', actions: [SETTLE, HELP, { ...SETTLE, name: 'resettle' }] };

    it('touches the documents of the types the table names, and no other', () => {
        expect(withoutHandlerSources('action', SETTLE)).toEqual(withoutActionHandlerSource(SETTLE));
        expect(withoutHandlerSources('object', INVOICE)).toEqual(withoutObjectHandlerSources(INVOICE));
        const other = { name: 'board', body: body('return;') };
        for (const type of ['skill', 'view']) {
            expect(carriesHandlerSources(type)).toBe(false);
            expect(withoutHandlerSources(type, other)).toBe(other);
        }
        // A key of `Object.prototype` is no type.
        for (const type of ['constructor', 'toString', '__proto__']) {
            expect(carriesHandlerSources(type)).toBe(false);
            expect(withoutHandlerSources(type, other)).toBe(other);
            expect(withheldHandlerSources(type, other, {})).toEqual([]);
        }
    });

    it('names each action whose source the served document lacks, and nothing when it was served whole', () => {
        expect(withheldHandlerSources('action', SETTLE, withoutActionHandlerSource(SETTLE))).toEqual(['handler-source:settle']);
        expect(withheldHandlerSources('action', SETTLE, SETTLE)).toEqual([]);
        expect(withheldHandlerSources('action', HELP, HELP)).toEqual([]);
        expect(withheldHandlerSources('object', INVOICE, withoutObjectHandlerSources(INVOICE)))
            .toEqual(['handler-source:settle', 'handler-source:resettle']);
        expect(withheldHandlerSources('object', INVOICE, INVOICE)).toEqual([]);
        // An equal copy served whole (a masked or pruned document that kept the sources) withholds nothing.
        expect(withheldHandlerSources('object', INVOICE, { ...INVOICE, actions: [...INVOICE.actions] })).toEqual([]);
    });

    it('counts an action the served document no longer holds only when it carried a source', () => {
        const served = { name: 'invoice', actions: [HELP] };
        expect(withheldHandlerSources('object', INVOICE, served)).toEqual(['handler-source:settle', 'handler-source:resettle']);
        expect(withheldHandlerSources('skill', SETTLE, {})).toEqual([]);
    });
});

describe('a hook and a job without the source of their handler', () => {
    const GUARD = { name: 'guard_total', object: 'invoice', events: ['beforeUpdate'], priority: 100, body: body('if (ctx.input.total < 0) throw new Error("no");') };
    const STAMP = { name: 'stamp_total', object: 'invoice', events: ['beforeInsert'], body: { language: 'expression', source: 'record.total * 2' } };
    const NAMED_HOOK = { name: 'named', object: 'invoice', events: ['afterInsert'], handler: 'registeredHandler' };
    const NIGHTLY = { name: 'nightly_sweep', schedule: { type: 'cron', expression: '0 1 * * *' }, body: body('return { swept: 0 };') };

    it('drops `body.source` of a hook and of a job and keeps every other key', () => {
        expect(withoutHandlerSources('hook', GUARD)).toEqual({ ...GUARD, body: { language: 'js', capabilities: ['api.read'], timeoutMs: 2000, memoryMb: 64 } });
        expect(withoutHandlerSources('job', NIGHTLY)).toEqual({ ...NIGHTLY, body: { language: 'js', capabilities: ['api.read'], timeoutMs: 2000, memoryMb: 64 } });
        expect(GUARD.body.source).toContain('ctx.input.total');
        expect(NIGHTLY.body.source).toBe('return { swept: 0 };');
    });

    it('treats an expression body as it treats a script body: one rule for every `body.source`', () => {
        expect(withoutHandlerSources('hook', STAMP)).toEqual({ ...STAMP, body: { language: 'expression' } });
        expect(withoutHandlerSources('action', { name: 'calc', type: 'script', body: STAMP.body })).toEqual({ name: 'calc', type: 'script', body: { language: 'expression' } });
    });

    it('returns the same object when the hook or the job names its code and carries none', () => {
        expect(withoutHandlerSources('hook', NAMED_HOOK)).toBe(NAMED_HOOK);
        const named = { name: 'sweep', handler: 'sweepProjectHealth' };
        expect(withoutHandlerSources('job', named)).toBe(named);
    });

    it('a `body` that is no script body (a text, a list, a number) is left out whole, at every place of the table', () => {
        for (const unjudged of ['return { swept: 0 };', ['return 1;'], 7, true]) {
            const { body: _hook, ...guard } = GUARD;
            expect(withoutHandlerSources('hook', { ...GUARD, body: unjudged })).toEqual(guard);
            const { body: _job, ...nightly } = NIGHTLY;
            expect(withoutHandlerSources('job', { ...NIGHTLY, body: unjudged })).toEqual(nightly);
            expect(withoutHandlerSources('action', { name: 'calc', type: 'script', body: unjudged })).toEqual({ name: 'calc', type: 'script' });
            expect(withoutHandlerSources('object', { name: 'invoice', actions: [{ name: 'calc', body: unjudged }, { name: 'help' }] })).toEqual({ name: 'invoice', actions: [{ name: 'calc' }, { name: 'help' }] });
            // And it counts as withheld for the validator of a cached read.
            expect(withheldHandlerSources('hook', { ...GUARD, body: unjudged }, guard)).toEqual(['handler-source:guard_total']);
        }
        // No body, and an empty one, are nothing to leave out.
        for (const none of [null, undefined]) {
            const bare = { ...NAMED_HOOK, body: none };
            expect(withoutHandlerSources('hook', bare)).toBe(bare);
        }
    });

    it('names what was withheld, for the validator of a cached read', () => {
        expect(withheldHandlerSources('hook', GUARD, withoutHandlerSources('hook', GUARD))).toEqual(['handler-source:guard_total']);
        expect(withheldHandlerSources('hook', GUARD, GUARD)).toEqual([]);
        expect(withheldHandlerSources('job', NIGHTLY, withoutHandlerSources('job', NIGHTLY))).toEqual(['handler-source:nightly_sweep']);
        expect(withheldHandlerSources('hook', NAMED_HOOK, NAMED_HOOK)).toEqual([]);
    });

    it('a document of an unknown type is served without the source at every place of every type', () => {
        expect(withoutHandlerSourcesOfAnyType(GUARD)).toEqual(withoutHandlerSources('hook', GUARD));
        expect(withoutHandlerSourcesOfAnyType(INVOICE_DOC)).toEqual(withoutHandlerSources('object', INVOICE_DOC));
        const view = { name: 'board', columns: ['name'] };
        expect(withoutHandlerSourcesOfAnyType(view)).toBe(view);
        for (const value of [null, undefined, 'text', 7, [GUARD]]) expect(withoutHandlerSourcesOfAnyType(value)).toBe(value);
    });
});

describe('[#47329] a flow without the source of its script steps', () => {
    const step = (id: string, source: string) => ({ id, type: 'script', label: id, config: { body: body(source), outputVariable: id } });
    const bare = (id: string) => ({ id, type: 'script', label: id, config: { body: { language: 'js', capabilities: ['api.read'], timeoutMs: 2000, memoryMb: 64 }, outputVariable: id } });
    const POST = { id: 'post', type: 'http', label: 'Post', config: { url: 'https://example.com', body: { source: 'web', nodes: [step('kept', 'data')] } } };
    const flowOf = (make: (id: string, source: string) => unknown) => ({
        name: 'leave_days',
        nodes: [
            { id: 'start', type: 'start' },
            make('top', 'return 1;'),
            { id: 'each', type: 'loop', config: { collection: 'rows', body: { nodes: [make('inLoop', 'return 2;')], edges: [] } } },
            { id: 'both', type: 'parallel', config: { branches: [{ nodes: [] }, { nodes: [make('inBranch', 'return 3;')] }] } },
            { id: 'safe', type: 'try_catch', config: { try: { nodes: [make('inTry', 'return 4;')] }, catch: { nodes: [make('inCatch', 'return 5;')] } } },
            { id: 'called', type: 'script', config: { function: 'count_days' } },
            POST,
        ],
        edges: [],
    });

    it('drops the source of every script step, nested ones included, and nothing else', () => {
        const flow = flowOf(step);
        const served = withoutHandlerSources('flow', flow);
        expect(served).toEqual(flowOf(bare));
        expect(served.nodes[6]).toBe(POST);
        expect(flow).toEqual(flowOf(step));
        expect(withheldHandlerSources('flow', flow, served)).toEqual([0, 1, 2, 3, 4].map((i) => `handler-source:#${i}`));
        expect(withheldHandlerSources('flow', flow, flow)).toEqual([]);
        expect(withoutHandlerSourcesOfAnyType(flow)).toEqual(served);
    });

    it('returns the same object when no step carries a script', () => {
        const flow = flowOf((id) => ({ id, type: 'script', config: { function: 'f' } }));
        expect(withoutHandlerSources('flow', flow)).toBe(flow);
        for (const other of [{ name: 'a' }, { nodes: 'x' }, { nodes: [null, { type: 'loop' }, { type: 'loop', config: { body: 'x' } }] }]) {
            expect(withoutHandlerSources('flow', other)).toBe(other);
        }
    });

    it('serves nothing unjudged below the depth the contract reads', () => {
        let nodes: unknown[] = [step('deep', 'return "secret";')];
        for (let i = 0; i < 40; i++) nodes = [{ id: `l${i}`, type: 'loop', config: { body: { nodes, edges: [] } } }];
        expect(JSON.stringify(withoutHandlerSources('flow', { name: 'deep', nodes }))).not.toContain('secret');
    });
});

const INVOICE_DOC = { name: 'invoice', actions: [SETTLE, HELP] };

describe('who is served handler source', () => {
    it('is the authoring pair, and the list is frozen', () => {
        expect([...HANDLER_SOURCE_READ_CAPABILITIES]).toEqual(['manage_metadata', 'studio.access']);
        expect(Object.isFrozen(HANDLER_SOURCE_READ_CAPABILITIES)).toBe(true);
        expect(Object.isFrozen(HANDLER_SOURCE_PLACES)).toBe(true);
    });

    it('a caller-context exit withholds it from every caller who holds neither capability', () => {
        expect(handlerSourceWithheldFrom({ userId: 'u', systemPermissions: ['manage_metadata'] })).toBe(false);
        expect(handlerSourceWithheldFrom({ userId: 'u', systemPermissions: ['studio.access', 'setup.access'] })).toBe(false);
        for (const caller of [
            { userId: 'u', systemPermissions: [] },
            { userId: 'u', systemPermissions: ['setup.access', 'setup.write', 'view_all_audit_log', 'manage_platform_settings'] },
            // Absence is never a grant.
            { userId: 'u' }, { userId: 'u', systemPermissions: 'manage_metadata' }, {}, null, undefined, 'manage_metadata',
        ]) {
            expect(handlerSourceWithheldFrom(caller)).toBe(true);
        }
    });
});

// ── The walk ──────────────────────────────────────────────────────────────────
//
// `HANDLER_SOURCE_PLACES` is a table, and a table goes stale: a type that gains
// a script body would be served whole to everyone until somebody remembered
// this module. So the table is checked against the schemas themselves. Every
// registered metadata type's schema is projected to JSON Schema and walked for
// the shape of a script body (an object that declares both `language` and
// `source`); the places found must be exactly the places the table names.

/** The paths, in the table's own spelling, at which `schema` accepts a script body. */
function scriptBodyPlaces(schema: z.ZodType): string[] {
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', cycles: 'ref', reused: 'inline' }) as Record<string, any>;
    const defs: Record<string, any> = { ...(json.$defs ?? {}), ...(json.definitions ?? {}) };
    const found = new Set<string>();
    const walk = (node: any, path: string[], seen: ReadonlySet<string>): void => {
        if (!node || typeof node !== 'object') return;
        if (typeof node.$ref === 'string') {
            if (seen.has(node.$ref)) return;
            const target = node.$ref === '#' ? json : defs[node.$ref.split('/').pop()!];
            walk(target, path, new Set([...seen, node.$ref]));
            return;
        }
        const props = node.properties;
        if (props && typeof props === 'object') {
            if ('language' in props && HANDLER_SOURCE_KEY in props) found.add(path.join('.'));
            for (const [key, value] of Object.entries(props)) walk(value, [...path, key], seen);
        }
        for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems'] as const) {
            for (const member of node[key] ?? []) walk(member, path, seen);
        }
        if (node.items) walk(node.items, [...path, '[]'], seen);
        if (node.additionalProperties && typeof node.additionalProperties === 'object') walk(node.additionalProperties, [...path, '*'], seen);
    };
    walk(json, [], new Set());
    return [...found].sort();
}

describe('the table names every place of the schema that accepts a script body', () => {
    const types = listMetadataTypeSchemaTypes();
    const walked: Record<string, string[]> = {};
    for (const type of types) {
        const places = scriptBodyPlaces(getMetadataTypeSchema(type)!);
        if (places.length > 0) walked[type] = places;
    }
    // A flow node's `config` is an open record in the flow's schema, so the walk
    // cannot see into it. The configs are walked one by one below.
    const { flow: flowPlaces, ...declared } = HANDLER_SOURCE_PLACES;
    const tabled = Object.fromEntries(
        Object.entries(declared).map(([type, paths]) => [type, paths.map((path) => path.join('.')).sort()]),
    );

    it('walks a real set of schemas, the three that carry a handler among them', () => {
        expect(types.length).toBeGreaterThan(20);
        for (const type of ['action', 'hook', 'job', 'object', 'flow', 'view']) expect(types).toContain(type);
    });

    it('every place the walk finds is in the table, and the table names no place the schema lacks', () => {
        expect(walked).toEqual(tabled);
    });

    it('`script` is the only node type whose config accepts a script body, at the place the table names', () => {
        const configs = { ...LEDGER_DECLARED_NODE_CONFIG_SCHEMAS, ...SCHEMALESS_NODE_CONFIG_SCHEMAS } as Record<string, z.ZodType>;
        expect(Object.keys(configs)).toEqual(expect.arrayContaining(['script', 'http', 'notify', 'subflow']));
        const found = Object.entries(configs).flatMap(([type, schema]) => scriptBodyPlaces(schema).map((place) => `${type}.${place}`));
        expect(found).toEqual(['script.body']);
        expect(flowPlaces).toEqual([['nodes', FLOW_SCRIPT_STEPS, 'config', 'body']]);
    });

    it('the walk is not vacuous: it finds a body it is shown, and nothing in a schema without one', () => {
        const Body = z.object({ language: z.literal('js'), source: z.string() });
        expect(scriptBodyPlaces(z.object({ name: z.string(), body: Body.optional() }))).toEqual(['body']);
        expect(scriptBodyPlaces(z.object({ steps: z.array(z.object({ run: Body })) }))).toEqual(['steps.[].run']);
        expect(scriptBodyPlaces(z.object({ byName: z.record(z.string(), z.object({ body: Body })) }))).toEqual(['byName.*.body']);
        expect(scriptBodyPlaces(z.object({ name: z.string(), source: z.string() }))).toEqual([]);
    });
});
