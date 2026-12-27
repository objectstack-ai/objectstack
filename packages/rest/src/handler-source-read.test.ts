// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46075] Handler source is served to authors: the document functions of
 * `./handler-source-read.ts`. The doors that call them are pinned in
 * `meta-alternate-door-read-gates.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import {
    withheldHandlerSources,
    withoutActionHandlerSource,
    withoutHandlerSources,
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
        for (const action of [HELP, NAMED, { name: 'odd', body: 'text' }, { name: 'empty', body: {} }, null, undefined, 'x', [SETTLE]]) {
            expect(withoutActionHandlerSource(action)).toBe(action);
        }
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

    it('touches `action` and `object` documents only', () => {
        expect(withoutHandlerSources('action', SETTLE)).toEqual(withoutActionHandlerSource(SETTLE));
        expect(withoutHandlerSources('object', INVOICE)).toEqual(withoutObjectHandlerSources(INVOICE));
        const hook = { name: 'stamp', body: body('return;') };
        for (const type of ['hook', 'skill', 'view', 'flow']) expect(withoutHandlerSources(type, hook)).toBe(hook);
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
