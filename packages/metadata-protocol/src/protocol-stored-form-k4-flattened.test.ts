// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D3, D6 rule 7, D7-c; #39393 K4] A stored `view` row in the
 * flattened 18.x form overlay shape — `{ object, viewKind: 'form', type,
 * sections }` at the top level, no `config` — holds the protocol-19 switch.
 *
 * The projection reads no form out of it (`projectViewForms`: "a
 * `viewKind: 'form'` item carries no `config` object"), so the ceremony has
 * nothing to move and the row holds the upgrade. Both places an operator
 * meets the row named the container fix ("a `form` or `formViews` entry that
 * is an object"), which this row has no slot for; saving it again keeps the
 * shape, and the major's view door refuses `viewKind: 'form'`. The fix both
 * now name is the one measured end to end over the real doors: delete the row
 * through its own door (`?package=` where it is bound), re-create its form as
 * a form item named `OBJECT.KEY` whose `config` carries the body, run again.
 *
 * The two places, read through a live protocol instance:
 *   - the census `os migrate stored-forms` and the switch precheck print
 *     (`listStoredFormsOf`, its `unreadable` hold's `action`);
 *   - the line the anonymous form doors report when they meet the row
 *     (`getUnreadableFormBodies`, which `GET /forms/:slug` and
 *     `POST /forms/:slug/submit` call).
 *
 * Control: an ordinary 18.x `OBJECT.KEY` form item (its body under `config`)
 * still moves, and a container whose `formViews` is not an object keeps the
 * container fix.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// check:test-source-alias — the protocol's lazy `@objectstack/lint` load is paid at collection, not in a case's window.
import '@objectstack/lint';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { listStoredFormsOf } from './protocol-stored-form-migration.js';

const BASE = 'com.acme.notes';
const OBJECT = 'app186_note';
const SLUG = 'note-quick';
const sharing = { enabled: true, allowAnonymous: true, publicLink: `/forms/${SLUG}` };

/** The K4 row: the flattened overlay a PUT of `{ object, viewKind: 'form', type, sections }` wrote on 18.6. */
const flattened = (name: string) => ({
    name, object: OBJECT, viewKind: 'form', label: 'Quick note',
    type: 'simple', sections: [{ fields: ['title', 'body'] }], sharing,
});

interface StoredRow { id: string; type: string; name: string; package_id: string | null; state: string; metadata: string }

const row = (name: string, packageId: string | null, body: Record<string, unknown>): StoredRow => ({
    id: `r_view_${name}_${packageId ?? 'unbound'}`, type: 'view', name, package_id: packageId, state: 'active', metadata: JSON.stringify(body),
});

/** A protocol over a `find`-only store: the census and the doors' report read stored rows and write nothing. */
function protocolOver(rows: StoredRow[]) {
    const engine: any = {
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = opts?.where ?? {};
            for (const k of Object.keys(where)) {
                if (k.startsWith('$')) throw new Error(`[test double] unsupported WHERE combinator '${k}'`);
            }
            const matched = rows.filter((r) => Object.entries(where).every(([k, v]) => v === undefined || (r as unknown as Record<string, unknown>)[k] === v));
            return opts?.limit === undefined ? matched : matched.slice(0, opts.limit);
        },
        registry: {
            registerItem: () => undefined,
            registerObject: () => undefined,
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
        },
    };
    return new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
}

/** Both readings of one stored row: the census hold, and the line the anonymous doors report. */
async function readings(rows: StoredRow[]) {
    const protocol = protocolOver(rows);
    const census = await listStoredFormsOf(protocol);
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
        await protocol.getUnreadableFormBodies();
    } finally {
        spy.mockRestore();
    }
    return { census, report: lines.filter((l) => l.startsWith('[Protocol] The stored view')) };
}

const CONTAINER_FIX = 'a `form` or `formViews` entry that is an object';

describe('[#39393 K4] a flattened 18.x form overlay row holds the switch, and both readings name the fix that clears it', () => {
    const savedWritable = process.env.OS_METADATA_WRITABLE;
    beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); });
    afterEach(() => {
        if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
        else process.env.OS_METADATA_WRITABLE = savedWritable;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
    });

    // Ablation: drop the shape's remedy (`flattenedFormItemRemedy` answers undefined) → both readings name the container fix again.
    it('bound to a package, under a name that is no form name: delete with `?package=`, re-create as OBJECT.KEY, re-point the old name', async () => {
        const name = `${OBJECT}_quick`;
        const { census, report } = await readings([row(name, BASE, flattened(name))]);
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.unreadable).toHaveLength(1);
        const [hold] = census.unreadable;
        expect(hold.cause).toBe('unreadable');
        expect(hold.row).toMatchObject({ type: 'view', name, packageId: BASE });
        for (const text of [hold.action, report[0]]) {
            expect(text).toContain(`DELETE /api/v1/meta/view/${name}?package=${BASE}`);
            expect(text).toContain(`a form item named '${OBJECT}.KEY'`);
            expect(text).toContain(`point anything that opened '${name}' at the new name`);
            expect(text).not.toContain(CONTAINER_FIX);
        }
        expect(report).toHaveLength(1);
        expect(report[0]).toContain(`/forms/${SLUG}`);
        expect(hold.action.startsWith('The upgrade writes nothing while this row stands, and it renames no form.')).toBe(true);
    });

    it('package-less, under its own OBJECT.KEY name: the DELETE door carries no `?package=`, and the form is re-created under the same name', async () => {
        const name = `${OBJECT}.quick`;
        const { census, report } = await readings([row(name, null, flattened(name))]);
        expect(census.precheck.canSwitch).toBe(false);
        const [hold] = census.unreadable;
        for (const text of [hold.action, report[0]]) {
            expect(text).toContain(`DELETE /api/v1/meta/view/${name});`);
            expect(text).toContain(`a form item named '${name}'`);
            expect(text).not.toContain('point anything that opened');
            expect(text).not.toContain(CONTAINER_FIX);
        }
    });

    it('control: an ordinary 18.x OBJECT.KEY form item, its body under `config`, is no hold and moves', async () => {
        const name = `${OBJECT}.quick`;
        const { name: _n, object, viewKind, label, ...config } = flattened(name);
        const { census, report } = await readings([row(name, null, { name, object, viewKind, label, config })]);
        expect(census.unreadable).toEqual([]);
        expect(report).toEqual([]);
        expect(census.forms.map((f: { form: string; outcome: string }) => [f.form, f.outcome])).toEqual([[name, 'move']]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('control: a container whose `formViews` is not an object keeps the container fix', async () => {
        const { census, report } = await readings([row(OBJECT, BASE, { name: OBJECT, object: OBJECT, formViews: 'not-a-map' })]);
        const [hold] = census.unreadable;
        expect(hold.cause).toBe('unreadable');
        expect(hold.action).toContain(CONTAINER_FIX);
        expect(report[0]).toContain(CONTAINER_FIX);
        expect(report[0]).not.toContain('DELETE /api/v1/meta/view/');
    });
});
