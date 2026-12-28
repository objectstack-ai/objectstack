// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which members of its scope roots a CEL predicate reads, answered from the
 * source text.
 *
 * The served-schema mask needs the answer, and this package carries no CEL
 * parser: the text is split into the tokens the grammar has (comments, quoted
 * strings, identifiers, single characters) and each root is read where it
 * stands. A read the tokens name is reported by name; a root used in any other
 * way is reported as {@link UNNAMED_MEMBER}, so a caller that hides what it
 * cannot attribute fails closed.
 */

/**
 * The member reported when a predicate uses a root in a way that names no
 * member: a computed key, the root handed on as a value, a method called on
 * it. No field has this name, so no readable set holds it.
 */
export const UNNAMED_MEMBER = '';

/** One token: a quoted string, an identifier, a number, or one character. */
const TOKEN = new RegExp([
    /[bBrR]?(?:"""(?:\\[\s\S]|(?!""")[^\\])*"""|'''(?:\\[\s\S]|(?!''')[^\\])*'''|"(?:\\[\s\S]|[^\\"\r\n])*"|'(?:\\[\s\S]|[^\\'\r\n])*')/,
    /[A-Za-z_][A-Za-z0-9_]*/,
    /\d+/,
    /[\s\S]/,
].map((part) => part.source).join('|'), 'y');

/**
 * The tokens of `source`, without its blanks and its CEL comments, or
 * `undefined` for a text with a quote that nothing closes, which is no CEL. A
 * comment is looked for only between tokens, so `//` in a quoted string opens
 * none.
 *
 * `undefined` too where CEL readers may split a text in two ways: a quote after
 * a backslash in a raw string (`r'\''`), and a carriage return alone in a
 * comment. `cel-root-member-reads.test.ts` compares this reader with the
 * platform's parser.
 */
function tokenize(source: string): string[] | undefined {
    const tokens: string[] = [];
    let at = 0;
    while (at < source.length) {
        if (source.startsWith('//', at)) {
            const end = source.indexOf('\n', at);
            const next = end === -1 ? source.length : end;
            if (/\r(?!\n|$)/.test(source.slice(at, next + 1))) return undefined;
            at = next;
            continue;
        }
        TOKEN.lastIndex = at;
        const token = TOKEN.exec(source)![0];
        if (token === '"' || token === "'") return undefined;
        // Three quotes open a long string, never an empty one and a third quote.
        if ((token === '""' || token === "''") && source[at + 2] === token[0]) return undefined;
        if (/^[rR]["']/.test(token) && /\\["']/.test(token)) return undefined;
        if (token.trim() !== '') tokens.push(token);
        at += token.length;
    }
    return tokens;
}

const isIdentifier = (token: string | undefined): token is string => token !== undefined && /^[A-Za-z_]\w*$/.test(token);

/** Whether a token can end the value a `.` reads a member of: a name, a literal, a closing bracket. */
const isOperand = (token: string | undefined): boolean => token !== undefined && token !== 'in' && /^\w|["')\]}]$/.test(token);

/** The text of a quoted string token, or `undefined` when it is none, holds an escape or is a string of bytes. */
function plainString(token: string | undefined): string | undefined {
    const match = token === undefined ? null : /^[rR]?("""|'''|"|')([\s\S]*)\1$/.exec(token);
    return match && !match[2]!.includes('\\') ? match[2]! : undefined;
}

/** The member the root at `index` is read by, or {@link UNNAMED_MEMBER}. */
function memberAt(tokens: readonly string[], index: number): string {
    let at = index + 1;
    const opener = tokens[at];
    if (opener !== '.' && opener !== '[') return UNNAMED_MEMBER;
    at += tokens[at + 1] === '?' ? 2 : 1;
    if (opener === '.') {
        const name = tokens[at];
        // `record.size()` calls a method on the root itself.
        return isIdentifier(name) && tokens[at + 1] !== '(' ? name : UNNAMED_MEMBER;
    }
    const key = plainString(tokens[at]);
    return key !== undefined && tokens[at + 1] === ']' ? key : UNNAMED_MEMBER;
}

/** What may stand before and after a comparison that is an operand of its own; `undefined` is the end of the text. */
const OPERAND_STARTS: ReadonlySet<string | undefined> = new Set([undefined, '(', '[', '{', ',', '?', ':', '&', '|']);
const OPERAND_ENDS: ReadonlySet<string | undefined> = new Set([undefined, ')', ']', '}', ',', '?', ':', '&', '|']);

/** `record == null`, `null != record`: asks whether the root is there and reads no member. */
function comparedWithNull(tokens: readonly string[], index: number): boolean {
    const comparesAt = (at: number) => (tokens[at] === '=' || tokens[at] === '!') && tokens[at + 1] === '=';
    if (comparesAt(index + 1) && tokens[index + 3] === 'null') {
        return OPERAND_STARTS.has(tokens[index - 1]) && OPERAND_ENDS.has(tokens[index + 4]);
    }
    return comparesAt(index - 2) && tokens[index - 3] === 'null'
        && OPERAND_STARTS.has(tokens[index - 4]) && OPERAND_ENDS.has(tokens[index + 1]);
}

/**
 * Every member of `roots` that `source` reads, in source order, duplicates
 * kept; {@link UNNAMED_MEMBER} for each use of a root that names none. A root's
 * name inside a quoted string or a comment, or as a member of something else
 * (`vars.record`), is not a use of the root. A text that is no CEL
 * ({@link tokenize}) and has a root's name in it reads {@link UNNAMED_MEMBER}.
 */
export function celRootMemberReads(source: string, roots: ReadonlySet<string>): string[] {
    const tokens = tokenize(source);
    if (!tokens) return (source.match(/\w+/g) ?? []).some((word) => roots.has(word)) ? [UNNAMED_MEMBER] : [];
    const reads: string[] = [];
    tokens.forEach((token, index) => {
        if (!roots.has(token)) return;
        const dot = tokens[index - 1] === '?' ? index - 2 : index - 1;
        // A dot with nothing before it to have members leaves the root a root.
        if (tokens[dot] === '.' && isOperand(tokens[dot - 1])) return;
        if (!comparedWithNull(tokens, index)) reads.push(memberAt(tokens, index));
    });
    return reads;
}

/**
 * The members of `roots` that prose names (`Locked while record.x is set`): a
 * description, or the comments and quoted strings of a source, which
 * {@link celRootMemberReads} passes over. Prose is no CEL: only the root, a dot
 * and the name without a blank name a field, so `Locked for the record. Ask
 * the owner.` names none.
 */
export function proseRootMemberReads(text: string, roots: ReadonlySet<string>): string[] {
    return [...roots].flatMap((root) => [...text.matchAll(new RegExp(`\\b${root}\\.([A-Za-z_]\\w*)`, 'g'))].map((match) => match[1]!));
}
