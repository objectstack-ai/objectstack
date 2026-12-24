// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The runtime authoring gate reads a type's stored rows under both spellings.
// Both reads go out together (one round on a remote store), and the rule over
// their answers stays: the plural's rows count only where the singular holds none.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ObjectStackProtocolImplementation } from './protocol.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/lint';

type Rows = Array<Record<string, unknown>>;

const row = (type: string, name: string) => ({ id: `${type}-${name}`, type, name, state: 'active', metadata: JSON.stringify({ name }) });

/** `foldStoredCollection` over stored `datasets`, with how many reads were open at once. */
async function fold(answers: Record<string, Rows | Error>) {
    const open = { now: 0, most: 0 };
    const asked: string[] = [];
    const engine = {
        registry: { listItems: () => [] },
        async find(_object: string, query: { where: { type: string } }): Promise<Rows> {
            asked.push(query.where.type);
            open.most = Math.max(open.most, ++open.now);
            await new Promise((resolve) => setTimeout(resolve, 0));
            open.now -= 1;
            const answer = answers[query.where.type] ?? [];
            if (answer instanceof Error) throw answer;
            return answer;
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never) as any;
    const items = (await protocol.foldStoredCollection([{ name: 'shipped' }], 'dataset', 'datasets')) as Array<{ name: string }>;
    return { names: items.map((item) => item.name).sort(), asked: asked.sort(), together: open.most };
}

describe('foldStoredCollection asks both spellings of a type together', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('and serves the singular rows alone when there are any', async () => {
        const read = await fold({ dataset: [row('dataset', 'one')], datasets: [row('datasets', 'old')] });
        expect(read).toEqual({ names: ['one', 'shipped'], asked: ['dataset', 'datasets'], together: 2 });
    });

    it('and serves the plural rows when the singular holds none', async () => {
        const read = await fold({ datasets: [row('datasets', 'old')] });
        expect(read).toEqual({ names: ['old', 'shipped'], asked: ['dataset', 'datasets'], together: 2 });
    });

    it('and a failed plural read costs nothing when the singular answered', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const read = await fold({ dataset: [row('dataset', 'one')], datasets: new Error('connection lost') });
        expect(read.names).toEqual(['one', 'shipped']);
        expect(warn).not.toHaveBeenCalled();
    });

    it.each([
        ['singular', { dataset: new Error('connection lost'), datasets: [row('datasets', 'old')] }],
        ['plural', { datasets: new Error('connection lost') }],
    ])('and a failed %s read that counts leaves the registered items, said once', async (_which, answers) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const read = await fold(answers);
        expect(read.names).toEqual(['shipped']);
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
