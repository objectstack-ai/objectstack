// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The data door judges a field name the object does not declare in two places:
 *
 *  1. An `$expand` entry's own `where` condition, at every nesting level, is
 *     judged against the entry's TARGET object — the same `INVALID_FIELD` / 400
 *     the top-level filter gives — so a name the target does not declare, named
 *     inside an expand condition, is refused rather than carried into the
 *     expansion sub-read. A name the target DOES declare passes and the read is
 *     handed to the engine.
 *  2. The top-level filter's name check follows every combinator level with no
 *     depth limit: an undeclared name nested beneath many `$and` groups is
 *     refused just as one at the top is.
 *
 * Asserted on the door, against a stub engine whose `find` returns rows: a
 * refusal throws before `find` is called; a served query reaches `find`. Each
 * refusal is paired with a declared-name control that must pass, so a door that
 * refused everything would fail the control.
 */

import '@objectstack/lint'; // [test-source-alias] pay the transform at collection: the source under test reaches a dynamic import('@objectstack/lint')
import { describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from './protocol.js';

const lookup = (name: string, reference: string) => ({ name, label: name, type: 'lookup', reference });

/** A source object with a declared filterable field and a lookup into a target. */
const SOURCE: ServiceObject = {
    name: 'ec_source',
    label: 'Source',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' },
        name: { name: 'name', label: 'Name', type: 'text' },
        status: { name: 'status', label: 'Status', type: 'text' },
        owner: lookup('owner', 'ec_owner'),
    },
} as unknown as ServiceObject;

/** The expand target: a lookup one hop further so a nested expand has a target too. */
const OWNER: ServiceObject = {
    name: 'ec_owner',
    label: 'Owner',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' },
        name: { name: 'name', label: 'Name', type: 'text' },
        team: lookup('team', 'ec_team'),
    },
} as unknown as ServiceObject;

const TEAM: ServiceObject = {
    name: 'ec_team',
    label: 'Team',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' },
        name: { name: 'name', label: 'Name', type: 'text' },
    },
} as unknown as ServiceObject;

const SCHEMAS: Record<string, unknown> = { ec_source: SOURCE, ec_owner: OWNER, ec_team: TEAM };

/** A name no object below declares. */
const UNDECLARED = 'ec_not_a_field';

function makeProtocol() {
    const find = vi.fn(async () => [{ id: 's1', name: 'source' }]);
    const engine: any = { registry: { getObject: (n: string) => SCHEMAS[n] }, find, findOne: vi.fn(), count: vi.fn(async () => 1) };
    return { p: new ObjectStackProtocolImplementation(engine), find };
}

/** `levels` nested `$and` groups wrapping `leaf`. */
function nest(levels: number, leaf: Record<string, unknown>): Record<string, unknown> {
    let node: Record<string, unknown> = leaf;
    for (let i = 0; i < levels; i++) node = { $and: [node] };
    return node;
}

describe('data door: an $expand entry condition is judged against its own target', () => {
    it('refuses a name the target does not declare, in an expand condition at depth 0', async () => {
        const { p, find } = makeProtocol();
        await expect(
            p.findData({ object: 'ec_source', query: { expand: { owner: { object: 'owner', where: { [UNDECLARED]: 1 } } } }, context: { userId: 'u1' } }),
        ).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400, object: 'ec_owner' });
        expect(find).not.toHaveBeenCalled();
    });

    it('refuses it nested one expand level deeper, judged against that level’s target', async () => {
        const { p, find } = makeProtocol();
        await expect(
            p.findData({
                object: 'ec_source',
                query: { expand: { owner: { object: 'owner', expand: { team: { object: 'team', where: { [UNDECLARED]: 1 } } } } } },
                context: { userId: 'u1' },
            }),
        ).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400, object: 'ec_team' });
        expect(find).not.toHaveBeenCalled();
    });

    it('CONTROL: a field the target declares, named in an expand condition, is served', async () => {
        const { p, find } = makeProtocol();
        await p.findData({ object: 'ec_source', query: { expand: { owner: { object: 'owner', where: { name: 'Pat' } } } }, context: { userId: 'u1' } });
        expect(find).toHaveBeenCalledTimes(1);
    });
});

describe('data door: the filter name check has no depth limit', () => {
    for (const levels of [33, 40] as const) {
        it(`refuses an undeclared name nested beneath ${levels} combinator levels`, async () => {
            const { p, find } = makeProtocol();
            await expect(
                p.findData({ object: 'ec_source', query: { where: nest(levels, { [UNDECLARED]: 1 }) }, context: { userId: 'u1' } }),
            ).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400, field: UNDECLARED });
            expect(find).not.toHaveBeenCalled();
        });

        it(`CONTROL: a declared name nested beneath ${levels} levels is served`, async () => {
            const { p, find } = makeProtocol();
            await p.findData({ object: 'ec_source', query: { where: nest(levels, { status: 'open' }) }, context: { userId: 'u1' } });
            expect(find).toHaveBeenCalledTimes(1);
        });
    }
});
