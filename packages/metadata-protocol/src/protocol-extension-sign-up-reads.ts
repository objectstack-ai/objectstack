// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a condition, a default and a validation rule read, and whether that is
 * the same for every new row of an object the sign-in library writes (#42788,
 * #44447).
 *
 * A rule that refuses one sample person may be there to decide who may sign up:
 * only the company's addresses, only one sign-in method. So a rule counts as
 * stopping every sign-up only when all it reads is the same on every new row.
 * The judge of the doors (`judgeExtensionSignUp`) and the boot
 * (`ExtensionSignUpBoot`, `@objectstack/objectql`) ask this one reading. Each
 * says for itself which fields are the same on every row, because the boot sees
 * every package and every hook, and a door sees one package.
 *
 * Pure: no I/O, no throw.
 */

import { parseCelToAst } from '@objectstack/formula';
import { isCurrentUserDefaultToken, isExpressionEnvelopeDefault, isNowDefaultToken } from '@objectstack/spec/data';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The functions whose answer depends on their arguments alone. Any other call,
 * `now()` for one, may answer differently for the next person.
 */
const PURE_CALLS: ReadonlySet<string> = new Set([
    'has', 'size', 'string', 'int', 'double', 'bool', 'timestamp', 'duration', 'date', 'datetime', 'isoDate', 'isoDatetime',
    'daysBetween', 'addDays', 'addMonths', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'upper', 'lower', 'trim', 'contains',
    'startsWith', 'endsWith', 'matches', 'joinNonEmpty', 'isBlank', 'isEmpty', 'coalesce', 'len',
]);

/** What a CEL condition or default reads: fields of `record`, and anything else that is not the same for every new row. */
export interface ExpressionReads {
    fields: Set<string>;
    others: Set<string>;
}

export function readsOfExpression(expression: unknown): ExpressionReads {
    const out: ExpressionReads = { fields: new Set(), others: new Set() };
    const source = typeof expression === 'string' ? expression : isRecord(expression) ? expression.source : undefined;
    const dialect = isRecord(expression) ? expression.dialect ?? 'cel' : 'cel';
    const ast = typeof source === 'string' && dialect === 'cel' ? parseCelToAst(source) : null;
    if (ast === null) {
        out.others.add('an expression that cannot be read');
        return out;
    }
    const walk = (node: unknown): void => {
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (!isRecord(node) || typeof node.op !== 'string') return;
        const { op, args } = node as { op: string; args: unknown };
        if (op === 'id') {
            // `previous` is null on every new row. A bare `record` hands over every column.
            if (args !== 'previous') out.others.add(args === 'record' ? 'the whole record' : `'${String(args)}'`);
            return;
        }
        if ((op === '.' || op === '.?' || op === '[]' || op === '[?]') && Array.isArray(args)) {
            const [from, key] = args as [unknown, unknown];
            const name = isRecord(key) && key.op === 'value' ? key.args : key;
            if (isRecord(from) && from.op === 'id' && from.args === 'record' && typeof name === 'string') {
                out.fields.add(name);
                return;
            }
            walk(from);
            walk(key);
            // The field may be the same for everyone, and what it points to can change any time.
            const inner = isRecord(from) && Array.isArray(from.args) ? from.args as unknown[] : [];
            if (isRecord(inner[0]) && inner[0].op === 'id' && inner[0].args === 'record' && typeof inner[1] === 'string') {
                out.others.add(`what '${inner[1]}' points to`);
            }
            return;
        }
        if (op === 'call' && Array.isArray(args) && !PURE_CALLS.has(String(args[0]))) out.others.add(`\`${String(args[0])}()\``);
        walk(args);
    };
    walk(ast);
    return out;
}

/** What a validation rule reads, its nested rules included. */
export function readsOfValidationRule(rule: unknown): ExpressionReads {
    if (!isRecord(rule)) return { fields: new Set(), others: new Set() };
    switch (rule.type) {
        case 'script':
        case 'cross_field':
            return readsOfExpression(rule.condition);
        case 'state_machine':
        case 'format':
        case 'json_schema':
            return { fields: new Set([String(rule.field)]), others: new Set() };
        case 'conditional': {
            const parts = [readsOfExpression(rule.when), readsOfValidationRule(rule.then), readsOfValidationRule(rule.otherwise)];
            return { fields: new Set(parts.flatMap((p) => [...p.fields])), others: new Set(parts.flatMap((p) => [...p.others])) };
        }
        default:
            return { fields: new Set(), others: new Set([`a rule of type '${String(rule.type)}'`]) };
    }
}

/**
 * Whether the value of a field nobody writes differs from one new row to the
 * next. `sameOnEveryRow` answers for the other fields its default reads; `seen`
 * holds the fields already on the way, so two defaults that read each other end.
 */
export function extensionDefaultVaries(
    field: string,
    body: Record<string, unknown>,
    sameOnEveryRow: (field: string, seen: ReadonlySet<string>) => boolean,
    seen: ReadonlySet<string> = new Set(),
): boolean {
    if (seen.has(field) || body.expression !== undefined || ['autonumber', 'summary', 'formula'].includes(String(body.type))) return true;
    const { defaultValue } = body;
    if (isCurrentUserDefaultToken(defaultValue) || isNowDefaultToken(defaultValue)) return true;
    if (!isExpressionEnvelopeDefault(defaultValue)) return false;
    const { fields, others } = readsOfExpression(defaultValue);
    const visited = new Set([...seen, field]);
    return others.size > 0 || [...fields].some((name) => !sameOnEveryRow(name, visited));
}
