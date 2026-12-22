// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #27948 (ruling A, step 2): a param's `helpText` becomes an ADR-0032
 * `template` slot, so a parsed declaration carries
 * `{ dialect: 'template', source }` where it carried a string.
 * `summarizeActionParams` joins the help into the agent-facing param
 * description; read as a plain value, the envelope printed
 * `Reason — [object Object]`. It reads the slot's text, the same sentence the
 * bare string gives.
 */

import { describe, it, expect } from 'vitest';

import { summarizeActionParams } from './action-execution.js';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/metadata';

const SOURCE = 'Why pause {{ record.name }}?';

const actionWith = (helpText: unknown): any => ({
    name: 'pause_account',
    type: 'script',
    params: [{ name: 'reason', label: 'Reason', type: 'text', helpText }],
});

describe('summarizeActionParams reads a template-envelope helpText (#27948)', () => {
    it('the envelope gives the same param description as the bare string', () => {
        const fromString = summarizeActionParams(actionWith(SOURCE), undefined);
        const fromEnvelope = summarizeActionParams(actionWith({ dialect: 'template', source: SOURCE }), undefined);
        expect(fromString[0].description).toBe(`Reason — ${SOURCE}`);
        expect(fromEnvelope).toEqual(fromString);
    });

    it('an envelope with no source falls back to the bound field description, as an absent helpText does', () => {
        const obj = { fields: { reason: { label: 'Reason', type: 'text', description: 'The field help' } } };
        const action = (helpText: unknown): any => ({
            name: 'pause_account',
            params: [{ field: 'reason', ...(helpText === undefined ? {} : { helpText }) }],
        });
        const absent = summarizeActionParams(action(undefined), obj);
        expect(absent[0].description).toBe('Reason — The field help');
        expect(summarizeActionParams(action({ dialect: 'template' }), obj)).toEqual(absent);
    });
});

// #28266: the slot also takes an inline locale map. The agent-facing tool
// schema reads it in the platform's source language — never the map object,
// and never the bound field's description in its place.
describe('summarizeActionParams reads a locale-map helpText (#28266)', () => {
    it('the map gives its `en` entry, the same param description as that bare string', () => {
        const map = { 'zh-CN': '为什么暂停 {{ record.name }}？', en: SOURCE };
        const fromMap = summarizeActionParams(actionWith(map), undefined);
        expect(fromMap).toEqual(summarizeActionParams(actionWith(SOURCE), undefined));
    });

    it('a map with no `en` entry gives its `default`, and the field description stays the fallback for none', () => {
        const obj = { fields: { reason: { label: 'Reason', type: 'text', description: 'The field help' } } };
        const action = (helpText: unknown): any => ({ name: 'pause_account', params: [{ field: 'reason', helpText }] });
        expect(summarizeActionParams(action({ default: 'Why', 'zh-CN': '原因' }), obj)[0].description)
            .toBe('Reason — Why');
        expect(summarizeActionParams(action({}), obj)[0].description).toBe('Reason — The field help');
    });
});
