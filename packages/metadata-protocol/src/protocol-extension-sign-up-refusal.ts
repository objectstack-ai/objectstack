// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An object extension that would stop people from being created or signed in is
 * refused (#42788, ruling record 7942120532 on #42783: refused from the start,
 * no warning release).
 *
 * The sign-in library writes its own tables (`managedBy: 'better-auth'`) with
 * its own columns and nothing else. A field a package adds there is empty on
 * every such write unless the platform fills it, so a field that demands a
 * value, or an index that every new row collides on, boots clean and then
 * answers every sign-up with an error.
 *
 * This module is the ONE judge. `os validate` and `os build` (`@objectstack/cli`)
 * ask it about every extension the stack carries, and the marketplace install
 * door (`@objectstack/cloud-connection`) asks it about the package it is
 * handed. The boot asks it too, and never refuses to start: it leaves the
 * setting out of what it serves (`ExtensionSignUpBoot`, `@objectstack/objectql`).
 * The setting decides, never the package: rules 1 to 5 read no id, namespace or
 * field suffix, rule 6 reads the id only to leave an owner's extension of its
 * own object alone, and the platform's own extension of `sys_sso_provider` is
 * judged like any other.
 *
 * ## What is refused
 *
 *  1. `required` with no value once the defaults are applied: no default, a
 *     default of `current_user` (nobody is signed in when a person signs up),
 *     or a default that is itself empty.
 *  2. `requiredWhen` that is true for the row the library writes, with no value.
 *  3. A default the field's own validation refuses, such as one below `min`.
 *     The engine applies a default before it validates, so this refuses every
 *     write, whether or not the field is required.
 *  4. `storage.notNull` with no value once the defaults are applied. An empty
 *     string is a value here, as it is to the database.
 *  5. `unique` over a constant, on the field or on an index: every field of the
 *     key holds the same value on each new row, from a default or from the
 *     library itself, so only the first row can be written.
 *  6. An owner field declared again beyond its display properties, whether or
 *     not that would stop a sign-up: the verdict and the sentence are
 *     {@link judgeRedeclaredOwnerFields}'s.
 *  7. A validation rule that refuses the row the library writes, when all it
 *     reads is the same on every new row: fields this package adds, with a
 *     fixed default or none. It is run by the insert path's own rule check.
 *
 * ## What is a warning instead
 *
 *  - A missing or empty value (1, 2, 4) when the same package declares a
 *    `beforeInsert` hook on that object. The hook may fill the field, and such an app signs
 *    people up; what a hook writes cannot be read off its declaration.
 *    A hook that code registers at start is on no declaration, so it lifts
 *    nothing here: such a package gives the field a default, which its hook
 *    still overwrites.
 *  - A condition or a default that cannot be evaluated here. It may read
 *    something only a running server has.
 *  - A validation rule that refuses the row and reads what differs from one new
 *    row to the next: a column of the object, such as `email`, a record a field
 *    points to, the person signed in, the time, or a field another package may
 *    add. It may be there to decide who may sign up. So is one of a package
 *    with a `beforeInsert` hook, which may fill what the rule reads.
 *
 * ## The emptiness and value rules are not restated
 *
 * Emptiness is `@objectstack/core`'s (`isMissing`, `isEmptyForRequired`), and a
 * default is judged by the insert path's own value rules, handed in by the door
 * ({@link SignUpRefusalSubject.checkValues}, and
 * {@link SignUpRefusalSubject.checkRules} for the rules): `@objectstack/objectql`
 * depends on this package, so it cannot be imported here. Predicates run on the engine the
 * write path runs them on.
 *
 * Not judged here: what only two packages do together, and what code registers
 * at start. Those take a server, and the boot tries them there.
 *
 * Pure: no I/O, no throw.
 */

import { isEmptyForRequired, isMissing } from '@objectstack/core';
import { ExpressionEngine } from '@objectstack/formula';
import {
    isCurrentUserDefaultToken,
    isExpressionEnvelopeDefault,
    isMultiValueField,
    isNowDefaultToken,
    type ValueShapeFieldDef,
} from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import {
    judgeRedeclaredOwnerFields,
    type ObjectOwnerDeclaration,
} from './protocol-extension-redeclared-owner-field.js';
import { extensionDefaultVaries, readsOfValidationRule } from './protocol-extension-sign-up-reads.js';

/** The `managedBy` of an object whose rows the sign-in library writes. */
const SIGN_IN_LIBRARY = 'better-auth';

/** Which rule a finding is about. */
export type ExtensionSignUpRule =
    | 'required'
    | 'required-when'
    | 'default-refused'
    | 'not-null'
    | 'unique'
    | 'redeclared-owner-field'
    | 'validation';

/** One refused setting of an extension of the sign-in library's tables, or one that may stop its writes. */
export interface ExtensionSignUpFinding {
    /** Where the setting sits in the judged body, e.g. `objectExtensions[0].fields.acme_code`. */
    path: string;
    rule: ExtensionSignUpRule;
    /** The extended object. */
    object: string;
    /** The field, for a field setting. */
    field: string | undefined;
    /** The index's fields, for an index. */
    index: string[] | undefined;
    /** The package the extension is written into. */
    packageId: string | undefined;
    /** The sentence: what is wrong, what it stops, the fix. */
    message: string;
}

/** What the judge answers: a refusal stops the door, a warning does not. */
export interface ExtensionSignUpVerdict {
    refusals: ExtensionSignUpFinding[];
    warnings: ExtensionSignUpFinding[];
}

/** What a door hands the judge. */
export interface SignUpRefusalSubject {
    /** The package the extensions are written into. */
    packageId: string | null | undefined;
    /** The package's `objectExtensions` entries. */
    objectExtensions: unknown;
    /** The package's `hooks` entries, read only for a `beforeInsert` on the extended object. */
    hooks?: unknown;
    /** The owner of an object by name. `undefined`, or an owner the sign-in library does not manage ⇒ not judged. */
    ownerOf: (object: string) => ObjectOwnerDeclaration | undefined;
    /**
     * The insert path's verdict on supplied values: `validateInsertValues` of
     * `@objectstack/objectql`. Throws when it refuses one.
     */
    checkValues: (schema: { fields: Record<string, any> }, row: Record<string, unknown>) => void;
    /**
     * The insert path's verdict of an object's validation rules on a new row:
     * `evaluateValidationRules` of `@objectstack/objectql`. Throws when an
     * `error` rule refuses it. `undefined` ⇒ rule 7 is not judged: only the
     * boot says so, because it tries the rules on the running server.
     */
    checkRules: ((schema: { fields: Record<string, any>; validations: unknown[] }, row: Record<string, unknown>, mode: 'insert') => unknown) | undefined;
    /** Prefix of every reported path, e.g. `packages[1].manifest.`. */
    at?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** A column the library fills: the same value on every new row, or a different one each time. */
interface LibraryValue {
    value: unknown;
    constant: boolean;
}

const same = (value: unknown): LibraryValue => ({ value, constant: true });
const differs = (sample: unknown): LibraryValue => ({ value: sample, constant: false });

const AT = '2026-01-01T00:00:00.000Z';

/**
 * What the sign-in library writes when a person signs up, on the four tables a
 * sign-up touches, beyond what the owner's own defaults supply. A column of
 * these tables named neither here nor by an owner default is empty on that
 * row. A sample stands in for a value that differs per row.
 *
 * `packages/qa/dogfood/test/extension-sign-up-refusal.dogfood.test.ts` signs
 * people up and compares the rows with this table, so a library upgrade that
 * writes other columns fails there.
 */
export const SIGN_UP_ROWS: Readonly<Record<string, Readonly<Record<string, LibraryValue>>>> = {
    sys_user: {
        id: differs('new-person'),
        name: differs('New Person'),
        email: differs('new.person@example.com'),
        created_at: differs(AT),
        updated_at: differs(AT),
        role: same('user'),
    },
    sys_account: {
        id: differs('new-account'),
        account_id: differs('new-person'),
        user_id: differs('new-person'),
        password: differs('hash'),
        created_at: differs(AT),
        updated_at: differs(AT),
        provider_id: same('credential'),
    },
    sys_session: {
        id: differs('new-session'),
        user_id: differs('new-person'),
        token: differs('token'),
        expires_at: differs(AT),
        created_at: differs(AT),
        updated_at: differs(AT),
        last_activity_at: differs(AT),
        ip_address: differs('127.0.0.1'),
        user_agent: differs('agent'),
        // One organization for everyone who joins it, so constant for the key rule.
        active_organization_id: same('organization'),
        sso_provider_recorded: same(true),
    },
    sys_member: {
        id: differs('new-member'),
        user_id: differs('new-person'),
        created_at: differs(AT),
        updated_at: differs(AT),
        organization_id: same('organization'),
        role: same('member'),
    },
};

/** What an unwritable row of each table means to a person. */
const CONSEQUENCE: Readonly<Record<string, string>> = {
    sys_user: 'nobody could sign up or be created',
    sys_account: 'nobody could sign up with a password or link a sign-in method',
    sys_session: 'nobody could sign in',
    sys_member: 'nobody could become a member of an organization',
};

const consequenceOf = (object: string): string =>
    CONSEQUENCE[object] ?? `the sign-in library could not create a '${object}' row`;

/** A field's value on a new row, as far as it can be told before the server runs. */
type NewRowValue =
    | { kind: 'empty' }
    | { kind: 'constant'; value: unknown }
    | { kind: 'filled'; value: unknown }
    | { kind: 'unknown'; reason: string };

/** The value of the options marked `default: true`, as the insert path reads them when there is no `defaultValue`. */
function optionDefault(field: Record<string, unknown>): unknown {
    if (!Array.isArray(field.options)) return undefined;
    const marked = field.options
        .filter((o): o is Record<string, unknown> => isRecord(o) && o.default === true && o.value !== undefined && o.value !== null)
        .map((o) => o.value);
    if (marked.length === 0) return undefined;
    return isMultiValueField(field as unknown as ValueShapeFieldDef) ? marked : marked[0];
}

const firstLine = (text: unknown): string => String(text).split('\n')[0]!;

/** What the insert path puts in `field` when the library names no value for it. */
function defaultedValue(field: Record<string, unknown>, record: Record<string, unknown>): NewRowValue {
    // Numbered by the driver or seeded by the engine; never the writer's to supply.
    if (field.type === 'autonumber' || field.type === 'summary') return { kind: 'filled', value: 1 };
    const dv = field.defaultValue;
    if (dv === undefined || dv === null) {
        const fromOption = optionDefault(field);
        return fromOption === undefined ? { kind: 'empty' } : { kind: 'constant', value: fromOption };
    }
    if (isExpressionEnvelopeDefault(dv)) {
        // The engine's own evaluation of a default on a system write: no acting user is bound.
        const result = ExpressionEngine.evaluate(dv as Parameters<typeof ExpressionEngine.evaluate>[0], { now: new Date(AT), record });
        if (!result.ok) return { kind: 'unknown', reason: firstLine(result.error.message) };
        return result.value === undefined || result.value === null
            ? { kind: 'empty' }
            : { kind: 'filled', value: result.value };
    }
    if (isCurrentUserDefaultToken(dv)) return { kind: 'empty' };
    if (isNowDefaultToken(dv)) return { kind: 'filled', value: AT };
    return { kind: 'constant', value: dv };
}

/** The fields of an object body, by name. */
function fieldsOf(definition: unknown): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = Object.create(null);
    if (!isRecord(definition)) return out;
    if (Array.isArray(definition.fields)) {
        for (const f of definition.fields) if (isRecord(f) && typeof f.name === 'string') out[f.name] = f;
    } else if (isRecord(definition.fields)) {
        for (const [name, f] of Object.entries(definition.fields)) if (isRecord(f)) out[name] = f;
    }
    return out;
}

/** The name of the package's own hook that runs before a row of `object` is created, if it declares one. */
function ownBeforeInsertHook(hooks: unknown, object: string): string | undefined {
    if (!Array.isArray(hooks)) return undefined;
    for (const hook of hooks) {
        if (!isRecord(hook) || !Array.isArray(hook.events) || !hook.events.includes('beforeInsert')) continue;
        const targets = Array.isArray(hook.object) ? hook.object : [hook.object];
        if (targets.includes(object) || targets.includes('*')) return typeof hook.name === 'string' ? hook.name : 'unnamed';
    }
    return undefined;
}

/** A condition over the new row, evaluated where and how the write path evaluates it. */
function holds(condition: unknown, record: Record<string, unknown>): { value: boolean } | { reason: string } {
    const expression = typeof condition === 'string' ? { dialect: 'cel', source: condition } : condition;
    const result = ExpressionEngine.evaluate(expression as Parameters<typeof ExpressionEngine.evaluate>[0], {
        record, extra: { previous: null },
    });
    return result.ok ? { value: result.value === true } : { reason: firstLine(result.error.message) };
}

/** The columns the engine stamps on an insert, whoever declares them. */
const STAMPED: ReadonlySet<string> = new Set(Object.values(SystemFieldName));

/** `field` without its conditions, which the rule check would judge too: rules 1 and 2 speak of those. */
function withoutConditions(field: Record<string, unknown>): Record<string, unknown> {
    const { requiredWhen: _requiredWhen, visibleWhen: _visibleWhen, ...rest } = field;
    if (!Array.isArray(rest.options)) return rest;
    return {
        ...rest,
        options: rest.options.map((option) => {
            if (!isRecord(option)) return option;
            const { visibleWhen: _optionVisibleWhen, ...kept } = option;
            return kept;
        }),
    };
}

/** Everything one package adds to one managed object. */
interface ExtendedObject {
    name: string;
    owner: ObjectOwnerDeclaration;
    fields: Array<{ name: string; path: string; body: Record<string, unknown> }>;
    indexes: Array<{ path: string; body: Record<string, unknown> }>;
    validations: Array<{ path: string; body: Record<string, unknown> }>;
}

/** The package's extensions of managed objects, one entry per object: two entries of one package on one object are one row. */
function extendedObjects(subject: SignUpRefusalSubject): ExtendedObject[] {
    if (!Array.isArray(subject.objectExtensions)) return [];
    const at = subject.at ?? '';
    const byName = new Map<string, ExtendedObject>();
    subject.objectExtensions.forEach((ext, i) => {
        if (!isRecord(ext) || typeof ext.extend !== 'string') return;
        const owner = subject.ownerOf(ext.extend);
        if (!owner || !isRecord(owner.definition) || owner.definition.managedBy !== SIGN_IN_LIBRARY) return;
        const target = byName.get(ext.extend) ?? { name: ext.extend, owner, fields: [], indexes: [], validations: [] };
        byName.set(ext.extend, target);
        const here = `${at}objectExtensions[${i}]`;
        for (const [name, body] of Object.entries(fieldsOf(ext))) target.fields.push({ name, path: `${here}.fields.${name}`, body });
        if (Array.isArray(ext.indexes)) {
            ext.indexes.forEach((body, n) => { if (isRecord(body)) target.indexes.push({ path: `${here}.indexes[${n}]`, body }); });
        }
        if (Array.isArray(ext.validations)) {
            ext.validations.forEach((body, n) => { if (isRecord(body)) target.validations.push({ path: `${here}.validations[${n}]`, body }); });
        }
    });
    return [...byName.values()];
}

/** Every setting of `subject` that stops the sign-in library's writes, or may. */
export function judgeExtensionSignUp(subject: SignUpRefusalSubject): ExtensionSignUpVerdict {
    const packageId = typeof subject.packageId === 'string' && subject.packageId !== '' ? subject.packageId : undefined;
    const refusals: ExtensionSignUpFinding[] = [];
    const warnings: ExtensionSignUpFinding[] = [];

    for (const target of extendedObjects(subject)) {
        const { name: object } = target;
        const ownerFields = fieldsOf(target.owner.definition);
        const from = packageId ? ` (package '${packageId}')` : '';
        const stops = consequenceOf(object);
        const hook = ownBeforeInsertHook(subject.hooks, object);

        // ── The new row ────────────────────────────────────────────────
        const known = SIGN_UP_ROWS[object];
        const values: Record<string, NewRowValue> = Object.create(null);
        for (const [name, body] of Object.entries(ownerFields)) {
            const written = known?.[name];
            if (written) {
                values[name] = { kind: written.constant ? 'constant' : 'filled', value: written.value };
                continue;
            }
            const defaulted = defaultedValue(body, {});
            // On a table with no recorded row, a column with no default may still be written by the library.
            values[name] = defaulted.kind === 'empty' && !known
                ? { kind: 'unknown', reason: `'${name}' is written by the sign-in library` }
                : defaulted;
        }
        const record: Record<string, unknown> = {};
        const put = (name: string, v: NewRowValue): void => {
            // An unknown column stays off the record, so a condition that reads it faults instead of reading a guess.
            if (v.kind !== 'unknown') record[name] = v.kind === 'empty' ? null : v.value;
        };
        for (const [name, v] of Object.entries(values)) put(name, v);
        const added = target.fields.filter((f) => !(f.name in ownerFields));
        for (const f of added) {
            values[f.name] = defaultedValue(f.body, record);
            put(f.name, values[f.name]!);
        }

        const field = (f: { name: string; path: string }, rule: ExtensionSignUpRule, message: string): ExtensionSignUpFinding =>
            ({ path: f.path, rule, object, field: f.name, index: undefined, packageId, message });

        // ── 6. Owner fields declared again ─────────────────────────────
        for (const r of judgeRedeclaredOwnerFields({
            packageId,
            objectExtensions: subject.objectExtensions,
            ownerOf: (name) => (name === object ? target.owner : undefined),
            at: subject.at,
        })) {
            refusals.push({
                path: r.path, rule: 'redeclared-owner-field', object, field: r.field, index: undefined, packageId, message: r.message,
            });
        }

        for (const f of added) {
            const label = `Extension field '${f.name}' on object '${object}'${from}`;
            const value = values[f.name]!;

            // ── 3. A default its own field refuses ─────────────────────
            if (value.kind === 'constant') {
                try {
                    subject.checkValues({ fields: { [f.name]: f.body } }, { [f.name]: value.value });
                } catch (err) {
                    refusals.push(field(f, 'default-refused',
                        `${label} has a default its own validation refuses (${firstLine((err as Error)?.message ?? err)}): change the `
                        + `default or the limit it breaks. The default is applied to every new row and then refused, so ${stops}.`));
                    continue;
                }
            }

            // ── 1, 2, 4. A demand for a value ──────────────────────────
            const missing = (rule: ExtensionSignUpRule, demand: string, drop: string): void => {
                const why = isCurrentUserDefaultToken(f.body.defaultValue)
                    ? 'its default `current_user` is empty while nobody is signed in'
                    : f.body.defaultValue === undefined || f.body.defaultValue === null
                        ? 'has no default'
                        : 'its default is empty';
                if (hook !== undefined) {
                    warnings.push(field(f, rule,
                        `${label} ${demand} and ${why}. The package's own hook '${hook}' runs before the row is created, so this is not `
                        + `refused, but if the hook leaves the field empty, ${stops}. A default is the safe way to fill it.`));
                    return;
                }
                refusals.push(field(f, rule,
                    `${label} ${demand} and ${why}: give it a default that is not empty, or ${drop}. A hook in your code that fills `
                    + `the field can stay: it still overwrites the default. The sign-in library creates every '${object}' row without `
                    + `this field, so ${stops}.`));
            };
            const undecided = (rule: ExtensionSignUpRule, what: string, reason: string): void => {
                warnings.push(field(f, rule,
                    `${label}: ${what} could not be evaluated for a new '${object}' row (${reason}). If it cannot be evaluated on the `
                    + `server either, ${stops}.`));
            };

            // A readonly or numbered field is never required of a writer.
            const askable = f.body.readonly !== true && f.body.type !== 'autonumber';
            const empty = value.kind === 'empty'
                || (value.kind !== 'unknown' && isEmptyForRequired(f.body as unknown as ValueShapeFieldDef, value.value));
            let demanded = false;

            if (f.body.required === true && askable) {
                const shown = f.body.visibleWhen === undefined || f.body.visibleWhen === null
                    ? { value: true }
                    : holds(f.body.visibleWhen, record);
                if (value.kind === 'unknown') {
                    undecided('required', 'its default', value.reason);
                    demanded = true;
                } else if (empty && 'reason' in shown) {
                    undecided('required', 'its `visibleWhen`', shown.reason);
                    demanded = true;
                } else if (empty && 'value' in shown && shown.value) {
                    missing('required', 'is `required`', 'drop `required`');
                    demanded = true;
                }
            }

            if (!demanded && f.body.requiredWhen !== undefined && f.body.requiredWhen !== null) {
                const when = holds(f.body.requiredWhen, record);
                if ('reason' in when) {
                    undecided('required-when', 'its `requiredWhen`', when.reason);
                } else if (when.value && value.kind === 'unknown') {
                    undecided('required-when', 'its default', value.reason);
                    demanded = true;
                } else if (when.value && (value.kind === 'empty' || isMissing((value as { value: unknown }).value)
                    // The record validator judges an address here as it does under `required`: no filled part is no address.
                    || (f.body.type === 'address' && empty))) {
                    missing('required-when', 'has a `requiredWhen` that is true for a new row', 'make the condition false for a new row');
                    demanded = true;
                }
            }

            const storage = isRecord(f.body.storage) ? f.body.storage : undefined;
            if (!demanded && storage?.notNull === true && value.kind === 'empty') {
                missing('not-null', 'is `storage.notNull`', 'drop `storage.notNull`');
            }

            // ── 5. Unique over a constant, on the field ────────────────
            if (f.body.unique && value.kind === 'constant') {
                refusals.push(field(f, 'unique',
                    `${label} is \`unique\` and has the default ${JSON.stringify(value.value)}: drop the default or \`unique\`. Every new `
                    + `'${object}' row gets the same value, so after the first one ${stops}.`));
            }
        }

        // ── 5. Unique over constants, on an index ──────────────────────
        for (const { path, body } of target.indexes) {
            if (!body.unique || !Array.isArray(body.fields) || body.fields.length === 0) continue;
            const key = body.fields.filter((k): k is string => typeof k === 'string');
            if (key.length === 0 || !key.every((k) => { const v = values[k]; return v?.kind === 'constant'; })) continue;
            const named = typeof body.name === 'string' ? ` '${body.name}'` : '';
            refusals.push({
                path, rule: 'unique', object, field: undefined, index: key, packageId,
                message: `Extension index${named} on object '${object}'${from} is unique over ${key.map((k) => `'${k}'`).join(', ')}: add a field `
                    + 'that differs for each row, or make the index not unique. Every new row the sign-in library creates has the same '
                    + `value in ${key.length > 1 ? 'all of them' : 'it'}, so after the first one ${stops}.`,
            });
        }

        // ── 7. A validation rule that refuses every new row ────────────
        if (subject.checkRules === undefined || target.validations.length === 0) continue;
        const fields = Object.fromEntries([...Object.entries(ownerFields), ...added.map((f) => [f.name, f.body] as const)]
            .map(([name, body]) => [name, withoutConditions(body)]));
        const sameOnEveryRow = (name: string, seen: ReadonlySet<string> = new Set()): boolean => {
            // The library may write any column of the object. A field this package does not add may be another's.
            if (STAMPED.has(name) || name in ownerFields) return false;
            const declaring = values[name]?.kind === 'unknown' ? [] : added.filter((f) => f.name === name);
            return declaring.length > 0 && declaring.every((f) => !extensionDefaultVaries(name, f.body, sameOnEveryRow, seen));
        };
        for (const { path, body } of target.validations) {
            let why: string | undefined;
            try {
                subject.checkRules({ fields, validations: [body] }, { ...record }, 'insert');
            } catch (err) {
                why = firstLine((err as Error)?.message ?? err).replace(/\.$/, '');
            }
            if (why === undefined) continue;
            const reads = readsOfValidationRule(body);
            const varies = [...[...reads.fields].filter((name) => !sameOnEveryRow(name)).map((name) => `'${name}'`), ...reads.others];
            const rule = `Extension validation rule ${typeof body.name === 'string' ? `'${body.name}'` : 'without a name'} on object '${object}'${from}`;
            const finding = (message: string): ExtensionSignUpFinding =>
                ({ path, rule: 'validation', object, field: undefined, index: undefined, packageId, message });
            if (varies.length > 0) {
                warnings.push(finding(`${rule} refuses the row tried for a new '${object}' (${why}). It depends on ${varies.join(', ')}, so it may `
                    + `refuse only some rows, and this is not refused. If it refuses all of them, ${stops}.`));
            } else if (hook !== undefined && reads.fields.size > 0) {
                warnings.push(finding(`${rule} refuses a new '${object}' row (${why}). The package's own hook '${hook}' runs before the row is `
                    + `created, so this is not refused, but if the hook does not change what the rule reads, ${stops}.`));
            } else {
                refusals.push(finding(`${rule} refuses every new '${object}' row (${why}): change it so that it accepts a row with only the `
                    + `defaults of your fields, or give the field it reads a default it accepts. The sign-in library creates every '${object}' `
                    + `row without your fields, so ${stops}.`));
            }
        }
    }
    return { refusals, warnings };
}

/**
 * The install door's sentence for a non-empty refusal list: how many, the first
 * one whole, and that nothing was installed. Every refusal is listed in the
 * answer's `details.refusals`.
 */
export function extensionSignUpInstallMessage(packageId: string, refusals: readonly ExtensionSignUpFinding[]): string {
    const n = refusals.length;
    return `Package '${packageId}' cannot be installed: ${n} extension setting${n > 1 ? 's' : ''} would stop people from signing in or `
        + `being created. ${refusals[0]?.path}: ${refusals[0]?.message}`
        + (n > 1 ? ` (${n - 1} more in \`details.refusals\`.)` : '')
        + ' Nothing was installed or written.';
}
