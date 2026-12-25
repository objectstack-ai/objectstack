// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up names no column the platform never returns: what the metadata
 * doors ask the engine, and how they answer.
 *
 * The judgement is the engine's (`ObjectQL#summaryReadRefusal`, pinned with a
 * real engine in `@objectstack/objectql`'s `summary-read-guard.test.ts`), and
 * the doors over HTTP are driven in dogfood
 * (`rollup-readable-columns.dogfood.test.ts`). Pinned here is what is between
 * the two: which bodies are asked about, which definition of the child the
 * engine is handed, what a draft save leaves to its publish, and the envelope.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { summaryReadSaveRefusal } from './protocol-save-door-refusals.js';

type Host = ThisParameterType<typeof summaryReadSaveRefusal>;

const lines = (over: Record<string, unknown> = {}) => ({
    type: 'summary', label: 'Lines', summaryOperations: { object: 'qa_line', function: 'count', filter: { code: 'x' }, ...over },
});
const deal = (fields: Record<string, unknown>) => ({ name: 'qa_deal', label: 'Deal', fields: { name: { type: 'text' }, ...fields } });

/**
 * An engine that refuses a filter on `code` when the child it is shown marks
 * `code` internal, or declares no `code` once `declares` is asked.
 * `extensions`: the fields extensions add to an object, by its name.
 */
function host(opts: { registered?: Record<string, unknown>; extensions?: Record<string, Record<string, unknown>>; declares?: boolean; drafts?: string[]; judges?: boolean; hiddenOn?: string } = {}) {
    const asked: Array<{ parent: string; field: string; child: unknown }> = [];
    const registered = opts.registered ?? {};
    const engine = {
        registry: {
            getObject: (name: string) => registered[name],
            getObjectContributors: (name: string) => (opts.extensions?.[name]
                ? [{ packageId: 'qa.ext', ownership: 'extend', definition: { fields: opts.extensions[name] } }] : []),
        },
        ...(opts.judges === false ? {} : {
            summaryReadRefusal(parent: string, field: string, operations: { object: string }, declared?: ReadonlyMap<string, unknown>) {
                const child = (declared?.get(operations.object) ?? registered[operations.object]) as { fields?: Record<string, { internal?: boolean }> } | undefined;
                asked.push({ parent, field, child });
                if (opts.declares && child?.fields && !child.fields.code) {
                    return { key: 'filter', object: operations.object, field: 'code', withheld: false, message: `no field ${parent}.${field}` };
                }
                return child?.fields?.code?.internal ? { key: 'filter', object: opts.hiddenOn ?? operations.object, message: `refused ${parent}.${field}` } : undefined;
            },
        }),
    };
    const self = {
        engine,
        listDrafts: async () => ({ drafts: (opts.drafts ?? []).map((name) => ({ name })) }),
    } as unknown as Host;
    const ask = (...args: Parameters<typeof summaryReadSaveRefusal>) => summaryReadSaveRefusal.call(self, ...args);
    return { ask, asked };
}

const hiddenLine = { name: 'qa_line', fields: { code: { type: 'text', internal: true } } };
const plainLine = { name: 'qa_line', fields: { code: { type: 'text' } } };

describe('a roll-up names no column the platform never returns: the doors', () => {
    it('answers 422 INVALID_METADATA with one finding per roll-up, at the key that names the column', async () => {
        const { ask } = host({ registered: { qa_line: hiddenLine } });
        const error = await ask('object', deal({ a: lines(), b: lines(), c: { type: 'number' } }), 'qa_deal');
        expect(error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(error!.issues).toEqual([
            { path: 'fields.a.summaryOperations.filter', message: 'refused qa_deal.a', code: 'custom' },
            { path: 'fields.b.summaryOperations.filter', message: 'refused qa_deal.b', code: 'custom' },
        ]);
        expect(error!.message).toContain('object/qa_deal failed spec validation');
    });

    it('judges an extension under the object it extends', async () => {
        const { ask, asked } = host({ registered: { qa_line: hiddenLine, qa_deal: deal({}) } });
        const error = await ask('object_extension', { extend: 'qa_deal', fields: { n__c: lines() } }, 'qa_deal_ext');
        expect(error!.issues[0]!.path).toBe('fields.n__c.summaryOperations.filter');
        expect(asked).toEqual([expect.objectContaining({ parent: 'qa_deal', field: 'n__c' })]);
    });

    it('judges a child of the same batch as the batch writes it, over the fields it is served with', async () => {
        const { ask, asked } = host({
            registered: { qa_line: { ...plainLine, fields: { ...plainLine.fields, dropped: { type: 'text' }, ext__c: { type: 'text' } } } },
            extensions: { qa_line: { ext__c: { type: 'text' } } },
        });
        expect(await ask('object', deal({ a: lines() }), 'qa_deal', [hiddenLine])).toMatchObject({ code: 'INVALID_METADATA' });
        const { fields } = asked[0]!.child as { fields: Record<string, unknown> };
        expect(fields).toMatchObject({ code: { type: 'text', internal: true }, ext__c: { type: 'text' }, created_by: { type: 'lookup' } });
        expect(fields).not.toHaveProperty('dropped');
        // The other way round: the batch gives the column back to its readers.
        const back = host({ registered: { qa_line: hiddenLine } });
        expect(await back.ask('object', deal({ a: lines() }), 'qa_deal', [plainLine])).toBeUndefined();
    });

    it('judges a column an object extension of the same batch adds to the child, whichever comes first', async () => {
        const extension = { extend: 'qa_line', fields: { code: { type: 'text', internal: true } } };
        const bare = { name: 'qa_line', fields: { title: { type: 'text' } } };
        for (const [registered, batch] of [[{ qa_line: bare }, [extension]], [{}, [bare, extension]], [{}, [extension, bare]]] as const) {
            const { ask, asked } = host({ registered });
            expect(await ask('object', deal({ a: lines() }), 'qa_deal', batch)).toMatchObject({ code: 'INVALID_METADATA' });
            expect(asked[0]!.child).toMatchObject({ name: 'qa_line', fields: { title: { type: 'text' }, code: { type: 'text', internal: true } } });
        }
    });

    it('judges a roll-up over the object itself on the body being saved', async () => {
        const { ask } = host();
        const own = { a: lines({ object: 'qa_deal' }), code: { type: 'text', internal: true } };
        expect(await ask('object', deal(own), 'qa_deal', 'drafts')).toMatchObject({ code: 'INVALID_METADATA' });
    });

    it('judges a body without a field it drops, and leaves a name no field declares yet to the publish', async () => {
        const own = { a: lines({ object: 'qa_deal' }) };
        const registered = { qa_deal: deal({ ...own, code: { type: 'text' } }), qa_line: { name: 'qa_line', fields: { title: { type: 'text' } } } };
        const { ask } = host({ registered, declares: true });
        expect((await ask('object', deal(own), 'qa_deal'))!.issues).toEqual([
            { path: 'fields.a.summaryOperations.filter', message: 'no field qa_deal.a', code: 'custom' },
        ]);
        expect(await ask('object', deal({ ...own, code: { type: 'text' } }), 'qa_deal')).toBeUndefined();
        expect(await ask('object', deal({ b: lines() }), 'qa_deal', 'drafts')).toBeUndefined();
        expect(await ask('object', deal({ b: lines() }), 'qa_deal')).toMatchObject({ code: 'INVALID_METADATA' });
        const added = host({ registered, extensions: { qa_deal: { code: { type: 'text' } } }, declares: true });
        expect(await added.ask('object', deal(own), 'qa_deal')).toBeUndefined();
    });

    it('leaves a column of an object that is itself a draft, the child or one the filter reaches, to the publish, and no other', async () => {
        const drafted = host({ registered: { qa_line: hiddenLine }, drafts: ['qa_line', 'qa_deal'] });
        expect(await drafted.ask('object', deal({ a: lines() }), 'qa_deal', 'drafts')).toBeUndefined();
        const reached = host({ registered: { qa_line: hiddenLine }, drafts: ['qa_person'], hiddenOn: 'qa_person' });
        expect(await reached.ask('object', deal({ a: lines() }), 'qa_deal', 'drafts')).toBeUndefined();
        expect(await reached.ask('object', deal({ a: lines() }), 'qa_deal')).toMatchObject({ code: 'INVALID_METADATA' });
        const other = host({ registered: { qa_line: hiddenLine }, drafts: ['qa_deal'] });
        expect(await other.ask('object', deal({ a: lines() }), 'qa_deal', 'drafts')).toMatchObject({ code: 'INVALID_METADATA' });
    });

    it('asks nothing of a body with no roll-up, of another type, or of an engine without the judgement', async () => {
        const { ask, asked } = host({ registered: { qa_line: hiddenLine } });
        expect(await ask('object', deal({}), 'qa_deal')).toBeUndefined();
        expect(await ask('view', deal({ a: lines() }), 'qa_deal')).toBeUndefined();
        expect(await ask('object', null, 'qa_deal')).toBeUndefined();
        expect(asked).toEqual([]);
        expect(await host({ judges: false }).ask('object', deal({ a: lines() }), 'qa_deal')).toBeUndefined();
    });
});
