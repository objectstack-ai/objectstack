// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46538] The reader in `cel-root-member-reads.ts` against the platform's CEL
 * parser. This package carries no parser, so the reader splits the text by
 * itself; the parser is a dev dependency, on a caret range. Whatever text the
 * parser accepts, a member it finds on a root is in the reader's answer, or the
 * answer holds {@link UNNAMED_MEMBER}: the reader names a read or says that it
 * cannot tell, and never passes one over.
 */

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseCelToAst } from '@objectstack/formula';
import { celRootMemberReads, UNNAMED_MEMBER } from './cel-root-member-reads.js';

const ROOTS = new Set(['record', 'parent']);

interface Node { op: string; args: unknown }
const isNode = (value: unknown): value is Node => !!value && typeof value === 'object' && typeof (value as Node).op === 'string';
const isRoot = (value: unknown): boolean => isNode(value) && value.op === 'id' && ROOTS.has(value.args as string);
const isNull = (value: unknown): boolean => isNode(value) && value.op === 'value' && value.args === null;

/** What the parser reads on the roots: the member's name, or `UNNAMED_MEMBER` for a root used in any other way. */
function readsInAst(node: unknown): string[] {
    if (Array.isArray(node)) return node.flatMap(readsInAst);
    if (!isNode(node)) return [];
    if (isRoot(node)) return [UNNAMED_MEMBER];
    if (!Array.isArray(node.args)) return readsInAst(node.args);
    const [first, second] = node.args as unknown[];
    if (isRoot(first)) {
        if ((node.op === '.' || node.op === '.?') && typeof second === 'string') return [second];
        if ((node.op === '[]' || node.op === '[?]') && isNode(second) && second.op === 'value' && typeof second.args === 'string') return [second.args];
        if ((node.op === '==' || node.op === '!=') && isNull(second)) return [];
    }
    if ((node.op === '==' || node.op === '!=') && isNull(first) && isRoot(second)) return [];
    return node.args.flatMap(readsInAst);
}

/** The reads of `source` the reader passes over; `undefined` when the parser refuses the text. */
function passedOver(source: string): string[] | undefined {
    const ast = parseCelToAst(source);
    if (!ast) return undefined;
    const answer = celRootMemberReads(source, ROOTS);
    return answer.includes(UNNAMED_MEMBER) ? [] : readsInAst(ast).filter((name) => !answer.includes(name));
}

describe('celRootMemberReads against the platform\'s CEL parser', () => {
    it.each([
        ["record.x > 0 && parent['y'] == 1", ['x', 'y']],
        ['record.?x.orValue(0) > 0', ['x']],
        ["parent[?'x'].orValue(0) > 0", ['x']],
        ['record.size() > 0 || [parent][0].x', [UNNAMED_MEMBER, UNNAMED_MEMBER]],
        ['record == null || null != parent', []],
        ["record[b'x'] == 1", [UNNAMED_MEMBER]],
    ])('CONTROL: the parser\'s own reads of %s', (source, reads) => {
        expect(readsInAst(parseCelToAst(source))).toEqual(reads);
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
        const answer = celRootMemberReads(source, ROOTS);
        expect(answer.includes(UNNAMED_MEMBER) || answer.includes('x')).toBe(true);
    });

    it('passes no read over in any text the parser accepts', () => {
        const root = fc.constantFrom('record', 'parent');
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
            if (readsInAst(parseCelToAst(source)).some((name) => name !== UNNAMED_MEMBER)) withRead += 1;
            expect(missed, source).toEqual([]);
        }), { numRuns: 5_000, seed: 46538 });
        // The comparison is only worth something on texts the parser took.
        expect(accepted).toBeGreaterThan(1_000);
        expect(withRead).toBeGreaterThan(300);
    });
});
