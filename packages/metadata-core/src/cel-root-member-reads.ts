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
 * The tokens of `source`, without its blanks and its CEL comments. A comment
 * is looked for only between tokens, so `//` in a quoted string opens none.
 */
function tokenize(source: string): string[] {
    const tokens: string[] = [];
    let at = 0;
    while (at < source.length) {
        if (source.startsWith('//', at)) {
            const end = source.indexOf('\n', at);
            at = end === -1 ? source.length : end;
            continue;
        }
        TOKEN.lastIndex = at;
        const token = TOKEN.exec(source)![0];
        if (token.trim() !== '') tokens.push(token);
        at += token.length;
    }
    return tokens;
}

const isIdentifier = (token: string | undefined): token is string => token !== undefined && /^[A-Za-z_]\w*$/.test(token);

/** The text of a quoted string token, or `undefined` when it is none or holds an escape. */
function plainString(token: string | undefined): string | undefined {
    const match = token === undefined ? null : /^[bBrR]?("""|'''|"|')([\s\S]*)\1$/.exec(token);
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

/** `record == null`, `null != record`: asks whether the root is there and reads no member. */
function comparedWithNull(tokens: readonly string[], index: number): boolean {
    const isComparison = (first: string | undefined, second: string | undefined) => (first === '=' || first === '!') && second === '=';
    const next = tokens[index + 1];
    if (isComparison(next, tokens[index + 2]) && tokens[index + 3] === 'null') return true;
    return next !== '.' && next !== '[' && isComparison(tokens[index - 2], tokens[index - 1]) && tokens[index - 3] === 'null';
}

/**
 * Every member of `roots` that `source` reads, in source order, duplicates
 * kept; {@link UNNAMED_MEMBER} for each use of a root that names none. A root's
 * name inside a quoted string or a comment, or as a member of something else
 * (`vars.record`), is not a use of the root.
 */
export function celRootMemberReads(source: string, roots: ReadonlySet<string>): string[] {
    const tokens = tokenize(source);
    const reads: string[] = [];
    tokens.forEach((token, index) => {
        if (!roots.has(token)) return;
        const before = tokens[index - 1];
        if (before === '.' || (before === '?' && tokens[index - 2] === '.')) return;
        if (!comparedWithNull(tokens, index)) reads.push(memberAt(tokens, index));
    });
    return reads;
}
