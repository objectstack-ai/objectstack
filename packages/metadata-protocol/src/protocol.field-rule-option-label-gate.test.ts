// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39722] The object save door refuses a field rule that compares a choice
 * field with an option LABEL, naming the value to write
 * (`field-rule-option-label`, `@objectstack/lint`
 * `validate-validation-rule-option-labels.ts`). The slots: a field's
 * `requiredWhen`, `readonlyWhen` and `visibleWhen`, and each option's
 * `visibleWhen`. No code here moves: the rule rides the registry entry that
 * already declares `object` and `object_extension`, the entry this door
 * filters. The rule's reach (each slot, negated comparands, extensions, what is
 * not judged) is pinned beside it in `@objectstack/lint`; this file pins the
 * real door's envelope, through `saveMetaItem`, on both write types.
 *
 * Measured on `origin/main` before the rule: each body below saved, and the
 * field rule never applied, because a choice field stores the option value and
 * the server evaluates the rule against the stored row (`rule-validator.ts`).
 *
 * Harness: the stateful `sys_metadata` double of
 * `protocol.unknown-picklist-binding-refusal.test.ts`, kept local, with a
 * registry whose live object universe the test states.
 *
 * ⚠️ This package reaches `@objectstack/lint` through its built `dist/`.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
}

const PKG = 'app.fieldruleprobe';
const RULE_ID = 'field-rule-option-label';

/** ADR-0048 overlay key — (type, name, org, state, package_id). */
const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;

/** Top-level eq + `$or` + `$in` + explicit-NULL, the subset these paths emit. */
function matchesWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            if (!(v as Array<Record<string, unknown>>).some((c) => matchesWhere(r, c))) return false;
            continue;
        }
        if (v === undefined) continue;
        const actual = (r as unknown as Record<string, unknown>)[k];
        if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
            if (!(v as { $in: unknown[] }).$in.includes(actual)) return false;
            continue;
        }
        if (v === null ? actual !== null && actual !== undefined : actual !== v) return false;
    }
    return true;
}

/** A protocol over a stateful double; `objects` is the live object universe the registry serves. */
function makeSession(objects: Array<Record<string, unknown>> = []) {
    const rows = new Map<string, Row>();
    const history: Array<Record<string, unknown>> = [];
    let nextId = 0;
    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of rows) if (matchesWhere(r, w)) return { key: k, row: r };
        return null;
    };
    const registry: any = {
        registerItem: () => {},
        registerObject: () => {},
        listItems: (type: string) => (type === 'object' ? objects : []),
        getItem: () => undefined,
        getAllObjects: () => objects,
        // The objects an `object_extension` may extend.
        getObject: (name: string) => objects.find((o) => o.name === name),
        // An installed authored base that declares no namespace.
        getPackage: (id: string) => (id === PKG ? { manifest: { id } } : undefined),
        getArtifactItem: () => undefined,
        isPackageDisabled: () => false,
    };
    const engine: any = {
        async findOne(table: string, o: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, o);
            if (table === 'sys_metadata_history') {
                return history.find((h) => Object.entries(o.where).every(([k, v]) => {
                    if (k.startsWith('$')) throw new Error(`history double: unsupported operator ${k}`);
                    return v === undefined || h[k] === v;
                })) ?? null;
            }
            if (table !== 'sys_metadata') return null;
            return findRow(o.where)?.row ?? null;
        },
        async find(table: string, o?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            // `check:objectql-double-limit` — the caller's bound, applied after the filter.
            const matched = Array.from(rows.values()).filter((r) => matchesWhere(r, o?.where ?? {}));
            return typeof o?.limit === 'number' ? matched.slice(0, o.limit) : matched;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            if (table === 'sys_metadata_history') {
                history.push({ ...data, id: `h_${nextId}` });
                return { id: `h_${nextId}` };
            }
            if (table !== 'sys_metadata') return { id: 'side_effect_skip' };
            const row = { ...(data as unknown as Row), id: `r_${nextId}` };
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, o: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, o);
            const found = findRow(o.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as unknown as Row) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, o: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(o);
            const found = findRow(o.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { return true; },
        registry,
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    return { protocol, rows };
}

const refusalOf = (run: Promise<unknown>) => run.then(() => null, (e: any) => e);

/** The stored rows of one item, as `type|state`. */
const stored = (rows: Map<string, Row>, name: string) =>
    [...rows.values()].filter((r) => r.name === name).map((r) => `${r.type}|${r.state}`).sort();

/** A schema-valid ticket whose `note` field carries `rules`. */
const fxTicket = (rules: Record<string, unknown> = {}) => ({
    name: 'fx_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: {
        name: { type: 'text', label: 'Name' },
        priority: {
            type: 'select',
            label: 'Priority',
            options: [{ label: 'Urgent', value: 'urgent' }, { label: 'Low', value: 'low' }],
        },
        note: { type: 'text', label: 'Note', ...rules },
    },
});

const expectRefusal = (err: any, paths: string[], hint: string) => {
    expect({ code: err?.code, status: err?.status }, String(err?.stack ?? err)).toEqual({ code: 'INVALID_METADATA', status: 422 });
    const issues = (err.issues ?? []).filter((i: any) => i.rule === RULE_ID);
    expect(issues.map((i: any) => i.path), `issues: ${JSON.stringify(err.issues)}`).toEqual(paths);
    for (const issue of issues) {
        expect(issue.severity).toBe('error');
        expect(issue.hint).toContain(hint);
    }
};

describe('[#39722] the object save door — a field rule comparing an option label', () => {
    it.each([
        ['requiredWhen', "record.priority == 'Urgent'"],
        ['readonlyWhen', "record.priority != 'Urgent'"],
        ['visibleWhen', "record.priority in ['Urgent']"],
    ])('an active save whose `%s` compares the label is REFUSED 422 naming the value, and nothing lands', async (slot, source) => {
        const { protocol, rows } = makeSession();

        const err = await refusalOf(protocol.saveMetaItem({
            packageId: PKG, type: 'object', name: 'fx_ticket', item: fxTicket({ [slot]: source }),
        }));

        expectRefusal(err, [`objects.fx_ticket.fields.note.${slot}`], "write 'urgent' in place of 'Urgent'");
        expect(stored(rows, 'fx_ticket')).toEqual([]);
    });

    it('an option `visibleWhen` comparing the label is REFUSED at its option, and nothing lands', async () => {
        const { protocol, rows } = makeSession();
        const item = fxTicket();
        (item.fields as Record<string, unknown>).channel = {
            type: 'select',
            label: 'Channel',
            options: [{ label: 'Phone', value: 'phone', visibleWhen: "record.priority == 'Low'" }],
        };

        const err = await refusalOf(protocol.saveMetaItem({ packageId: PKG, type: 'object', name: 'fx_ticket', item }));

        expectRefusal(err, ['objects.fx_ticket.fields.channel.options[0].visibleWhen'], "write 'low' in place of 'Low'");
        expect(stored(rows, 'fx_ticket')).toEqual([]);
    });

    it('the same field rule written with the option VALUE saves, and the row lands', async () => {
        const { protocol, rows } = makeSession();

        const result = await protocol.saveMetaItem({
            packageId: PKG, type: 'object', name: 'fx_ticket', item: fxTicket({ requiredWhen: "record.priority == 'urgent'" }),
        });

        expect(result.success).toBe(true);
        expect(stored(rows, 'fx_ticket')).toEqual(['object|active']);
    });

    it('a DRAFT save of the label field rule is not judged by this rule', async () => {
        const { protocol, rows } = makeSession();

        const result = await protocol.saveMetaItem({
            packageId: PKG, type: 'object', name: 'fx_ticket', mode: 'draft', item: fxTicket({ requiredWhen: "record.priority == 'Urgent'" }),
        });

        expect(result.success).toBe(true);
        expect(stored(rows, 'fx_ticket')).toEqual(['object|draft']);
    });
});

describe('[#39722] the object_extension save door — an added field\'s rule comparing the target\'s option label', () => {
    it('an active save is REFUSED 422 at the entry, naming the value, and nothing lands', async () => {
        const { protocol, rows } = makeSession([fxTicket()]);

        const err = await refusalOf(protocol.saveMetaItem({
            packageId: PKG, type: 'object_extension', name: 'fx_ticket',
            item: { extend: 'fx_ticket', fields: { escalation: { type: 'text', label: 'Escalation', readonlyWhen: "record.priority == 'Urgent'" } } },
        }));

        expectRefusal(err, ['objectExtensions[0].fields.escalation.readonlyWhen'], "write 'urgent' in place of 'Urgent'");
        expect(stored(rows, 'fx_ticket')).toEqual([]);
    });

    it('the same entry written with the option VALUE saves', async () => {
        const { protocol, rows } = makeSession([fxTicket()]);

        const result = await protocol.saveMetaItem({
            packageId: PKG, type: 'object_extension', name: 'fx_ticket',
            item: { extend: 'fx_ticket', fields: { escalation: { type: 'text', label: 'Escalation', readonlyWhen: "record.priority == 'urgent'" } } },
        });

        expect(result.success).toBe(true);
        expect(stored(rows, 'fx_ticket')).toEqual(['object_extension|active']);
    });
});
