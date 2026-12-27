// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const parsed = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock('@objectstack/formula', async (original) => {
    const real = await original<typeof import('@objectstack/formula')>();
    return {
        ...real,
        validateExpression: (...args: Parameters<typeof real.validateExpression>) => {
            parsed.calls.push(args);
            return real.validateExpression(...args);
        },
    };
});

import { validateExpression } from '@objectstack/formula';
import { expressionJudge, resetExpressionVerdictsForTests } from './expression-verdicts.js';

const deal = (types: Record<string, string>) => ({
    objectName: 'deal', fields: Object.keys(types), fieldTypes: types, scope: 'flattened' as const,
});

describe('#46073 — an expression judged before is not parsed again', () => {
    beforeEach(() => { resetExpressionVerdictsForTests(); parsed.calls.length = 0; });

    it('gives the same answer for the same expression and schema, parsed once', () => {
        const hint = () => deal({ amount: 'number', stage: 'text' });
        const first = expressionJudge(hint())('predicate', 'record.amout > 3');
        const again = expressionJudge(hint())('predicate', 'record.amout > 3');
        expect(parsed.calls).toHaveLength(1);
        expect(again).toBe(first);
        expect(first).toEqual(validateExpression('predicate', 'record.amout > 3', hint()));
        expect([...first.errors, ...first.warnings].length).toBeGreaterThan(0);
    });

    it('judges anew for another expression, role, dialect, field list or field type', () => {
        const hint = deal({ amount: 'number' });
        expressionJudge(hint)('predicate', 'record.amount > 3');
        expressionJudge(hint)('predicate', 'record.amount > 4');
        expressionJudge(hint)('value', 'record.amount > 3');
        expressionJudge(hint)('predicate', { dialect: 'cel', source: 'record.amount > 3' });
        expressionJudge(hint)('predicate', { dialect: 'template', source: 'record.amount > 3' });
        expressionJudge(deal({ amount: 'number', stage: 'text' }))('predicate', 'record.amount > 3');
        expressionJudge(deal({ amount: 'text' }))('predicate', 'record.amount > 3');
        expressionJudge()('predicate', 'record.amount > 3');
        expect(parsed.calls).toHaveLength(8);
    });

    it('a refusal is given again, with its message', () => {
        const first = expressionJudge()('predicate', 'record.amount >');
        expect(first.ok).toBe(false);
        expect(expressionJudge()('predicate', 'record.amount >')).toEqual(first);
        expect(parsed.calls).toHaveLength(1);
    });

    it('never keeps an answer for an envelope whose source is not text', () => {
        const odd = (source: unknown) => ({ dialect: 'cel', source }) as never;
        const number = expressionJudge()('predicate', odd(5));
        const list = expressionJudge()('predicate', odd([]));
        expect(number.errors[0]?.message).not.toBe(list.errors[0]?.message);
        expect(parsed.calls).toHaveLength(2);
    });

    it('holds a bounded number of answers', () => {
        const judge = expressionJudge();
        for (let i = 0; i <= 1024; i++) judge('template', `row ${i}`);
        parsed.calls.length = 0;
        judge('template', 'row 1024');
        expect(parsed.calls).toHaveLength(0);
        judge('template', 'row 0');
        expect(parsed.calls).toHaveLength(1);
    });
});
