// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46538] The reader in `cel-root-member-reads.ts` against the platform's CEL
 * parser. This package carries no parser, so the reader splits the text by
 * itself; the parser is a dev dependency, on a caret range. Whatever text the
 * parser accepts, a member it finds on a root is in the reader's answer, or the
 * answer holds {@link UNNAMED_MEMBER}: the reader names a read or says that it
 * cannot tell, and never passes one over. Asked once for the row and once for
 * the header, as the schema mask asks.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseCelToAst } from '@objectstack/formula';
import { celRootMemberReads, UNNAMED_MEMBER } from './cel-root-member-reads.js';

/** The roots the mask asks about together (`ROW_ROOTS` and the header in `object-schema-fls-references.ts`): the row's, and the header's. */
const ROW: ReadonlySet<string> = new Set(['record', 'previous']);
const HEADER: ReadonlySet<string> = new Set(['parent']);
const ROOT_SETS = [ROW, HEADER];

interface Node { op: string; args: unknown }
const isNode = (value: unknown): value is Node => !!value && typeof value === 'object' && typeof (value as Node).op === 'string';
const isNull = (value: unknown): boolean => isNode(value) && value.op === 'value' && value.args === null;

/** What the parser reads on `roots`: the member's name, or `UNNAMED_MEMBER` for a root used in any other way. */
function readsInAst(node: unknown, roots: ReadonlySet<string>): string[] {
    const isRoot = (value: unknown): boolean => isNode(value) && value.op === 'id' && roots.has(value.args as string);
    const reads = (inner: unknown): string[] => {
        if (Array.isArray(inner)) return inner.flatMap(reads);
        if (!isNode(inner)) return [];
        if (isRoot(inner)) return [UNNAMED_MEMBER];
        if (!Array.isArray(inner.args)) return reads(inner.args);
        const [first, second] = inner.args as unknown[];
        if (isRoot(first)) {
            if ((inner.op === '.' || inner.op === '.?') && typeof second === 'string') return [second];
            if ((inner.op === '[]' || inner.op === '[?]') && isNode(second) && second.op === 'value' && typeof second.args === 'string') return [second.args];
            if ((inner.op === '==' || inner.op === '!=') && isNull(second)) return [];
        }
        if ((inner.op === '==' || inner.op === '!=') && isNull(first) && isRoot(second)) return [];
        return inner.args.flatMap(reads);
    };
    return reads(node);
}

/** The reads of `source` the reader passes over, for each root set apart; `undefined` when the parser refuses the text. */
function passedOver(source: string): string[] | undefined {
    const ast = parseCelToAst(source);
    if (!ast) return undefined;
    return ROOT_SETS.flatMap((roots) => {
        const answer = celRootMemberReads(source, roots);
        return answer.includes(UNNAMED_MEMBER) ? [] : readsInAst(ast, roots).filter((name) => !answer.includes(name));
    });
}

describe('celRootMemberReads against the platform\'s CEL parser', () => {
    it.each([
        ["record.x > 0 && parent['y'] == previous.z", ['x', 'z'], ['y']],
        ['record.?x.orValue(0) > 0', ['x'], []],
        ["parent[?'x'].orValue(0) > 0", [], ['x']],
        ['record.size() > 0 || [parent][0].x', [UNNAMED_MEMBER], [UNNAMED_MEMBER]],
        ['record == null || null != parent || previous == null', [], []],
        ["record[b'x'] == 1", [UNNAMED_MEMBER], []],
    ])('CONTROL: the parser\'s own reads of %s', (source, row, header) => {
        expect(ROOT_SETS.map((roots) => readsInAst(parseCelToAst(source), roots))).toEqual([row, header]);
        expect(passedOver(source)).toEqual([]);
    });

    it.each([
        // A quote after a backslash in a raw string: the parser goes on with the string.
        ["r'\\'' == record['x']", true],
        ["r'\\' == record['x'] + 'x'", false],
        // A carriage return alone in a comment: the parser goes on with the comment.
        ["true // c\r && record['x'] > 0", true],
        ["true // c\r\n && record['x'] > 0", true],
        // A dot with no value before it: the parser refuses the text.
        ["true && .record['x'] > 0", false],
        ['1 in .record.x', false],
        ['[1, .record.x]', false],
    ])('names the read or cannot tell, where a text could be split in two ways: %j', (source, accepted) => {
        expect(parseCelToAst(source) !== null).toBe(accepted);
        expect(passedOver(source) ?? []).toEqual([]);
        const answer = celRootMemberReads(source, ROW);
        expect(answer.includes(UNNAMED_MEMBER) || answer.includes('x')).toBe(true);
    });

    it('passes no read over in any text the parser accepts', () => {
        const root = fc.constantFrom('record', 'previous', 'parent');
        const blank = fc.constantFrom('', '', '', ' ', '\n', '\t', '\r\n', ' // it\'s "record.b"\n', '//\n', ' // \r .\n');
        const text = fc.constantFrom("'a'", '"b"', "'''c'''", '"""d"""', "r'a'", "R\"b\"", "b'c'", "'\\x61'", "'a\\'b'", "r'\\''", '"//"', "'record.a'", "''", '"""a"b\'"""');
        const { predicate } = fc.letrec<{ predicate: string; value: string }>((tie) => ({
            value: fc.oneof(
                { depthSize: 'small', withCrossShrink: true },
                root,
                text,
                fc.constantFrom('1', '1.5', 'null', 'true', 'other', 'r', 'b'),
                fc.tuple(root, blank, fc.constantFrom('.', '.?'), blank, fc.constantFrom('a', 'b', 'record')).map((parts) => parts.join('')),
                fc.tuple(root, blank, fc.constantFrom('[', '[?'), blank, text, blank, fc.constant(']')).map((parts) => parts.join('')),
                fc.tuple(tie('value'), blank, fc.constantFrom('.a', '.record', '.?b', "['a']", '[0]', '.size()', ".exists(r, r.a == 'b')")).map((parts) => parts.join('')),
                tie('predicate').map((inner) => `(${inner})`),
                tie('predicate').map((inner) => `[${inner}]`),
                tie('predicate').map((inner) => `{'k': ${inner}}`),
                tie('predicate').map((inner) => `has(${inner})`),
            ),
            predicate: fc.oneof(
                { depthSize: 'small', withCrossShrink: true },
                tie('value'),
                fc.tuple(tie('value'), blank, fc.constantFrom('==', '!=', '&&', '||', '+', '-', '<', '/', ' in '), blank, tie('value')).map((parts) => parts.join('')),
                fc.tuple(tie('value'), tie('value'), tie('value')).map(([a, b, c]) => `${a} ? ${b} : ${c}`),
                tie('value').map((inner) => `!${inner}`),
            ),
        }));
        let accepted = 0;
        let withRead = 0;
        fc.assert(fc.property(predicate, (source) => {
            const missed = passedOver(source);
            if (missed === undefined) return;
            accepted += 1;
            if (ROOT_SETS.some((roots) => readsInAst(parseCelToAst(source), roots).some((name) => name !== UNNAMED_MEMBER))) withRead += 1;
            expect(missed, source).toEqual([]);
        }), { numRuns: 5_000, seed: 46538 });
        // The comparison is only worth something on texts the parser took.
        expect(accepted).toBeGreaterThan(1_000);
        expect(withRead).toBeGreaterThan(300);
    });
});
