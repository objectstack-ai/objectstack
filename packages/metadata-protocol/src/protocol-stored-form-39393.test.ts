// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D2, D7] The body the stored-form ceremony writes, and the
 * census's verdict on it (`protocol-stored-form-bodies.ts`).
 *
 * The ceremony moves a stored old-shape form "with its body as written". The
 * old shapes bind a form with `data` (`{ provider: 'object', object }`), which
 * a `form` item refuses by name: a moved row that kept it was served
 * `valid: false`, and the `form` save door refused the same body. The move now
 * drops a plain object binding, as the source conversion
 * `view-forms-to-form-items` does; any body the `form` schema still refuses is
 * named by the census (`bodyRefusals`), which refuses the run before anything
 * is written, and a stored `form` row served invalid today is named with the
 * door of the package it is saved in.
 *
 * The rows are built as the `form` read builds them
 * (`storedViewRowHoldings`), and the plans by the census's own planner.
 */
import { describe, expect, it } from 'vitest';
// Paid during collection, not inside a case's clocked window (check:test-source-alias):
// the verdict's diagnostics reach it through a dynamic import.
import '@objectstack/lint';
import { installedManifestsOf } from '@objectstack/metadata-core';
import { deriveViewContainerObject, expandViewContainer } from '@objectstack/spec';
import { FormSchema } from '@objectstack/spec/ui';
import { storedViewRowHoldings, type StoredFormPlace } from './protocol-form-reads.js';
import { formatStoredMigrationReport, type StoredMigrationReport, type StoredMigrationRow } from './stored-migration.js';
import {
    plannedFormWrite,
    servedFormBody,
    storedFormBodyRefusals,
    storedFormBodyRefusalText,
    withoutPlainObjectBinding,
} from './protocol-stored-form-bodies.js';
import {
    planStoredForms,
    type PairFixReading,
    type ShippedForm,
    type StoredFormAddressPlan,
    type StoredFormPlanInput,
} from './protocol-stored-form-migration.js';

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const OBJECT = 'crm_lead';
const NAME = `${OBJECT}.intake`;
const SLUG = 'lead-intake';
const BINDING = { provider: 'object', object: OBJECT };

const expandHost = {
    expandStoredViewContainers: (_type: string, entries: readonly { data: unknown; packageId: string | undefined }[]) =>
        entries.flatMap((container) => {
            const object = deriveViewContainerObject(container.data) ?? '';
            return expandViewContainer(object, container.data).map((item) => ({ item: item as unknown as Record<string, unknown>, container }));
        }),
} as never;

/**
 * The runtime door's expansion of a container named apart from its object,
 * filed against another package's object: under its own name
 * (`expandUnderOwnName`), so its form members are `OBJECT.CONTAINER.KEY`.
 */
const ownNameHost = {
    expandStoredViewContainers: (_type: string, entries: readonly { data: unknown; packageId: string | undefined }[]) =>
        entries.flatMap((container) => {
            const data = container.data as { name: string; object: string };
            return expandViewContainer(`${data.object}.${data.name}`, data)
                .map((item) => ({ item: { ...item, object: data.object } as unknown as Record<string, unknown>, container }));
        }),
} as never;

const sharing = (enabled: boolean) => ({ sharing: { publicLink: `/forms/${SLUG}`, enabled, allowAnonymous: true } });

/** A stored container, as Studio saved it on 18.x: its forms carry the old `data` binding. */
function containerRow(name: string, data: Record<string, unknown>, packageId?: string, host = expandHost): StoredFormPlace {
    const entry = { name, data: { name, ...data }, packageId, organizationId: null, type: 'view' };
    return { type: 'view', packageId, entry, grain: 'expansion', holds: storedViewRowHoldings(host, entry) };
}

/** A stored `form` row: a pair's declared override when bound to the pair. */
function formRow(body: Record<string, unknown>, packageId?: string): StoredFormPlace {
    const data = { name: NAME, object: OBJECT, ...body };
    const entry = { name: NAME, data, packageId, organizationId: null, type: 'form' };
    return { type: 'form', packageId, entry, grain: 'item', holds: new Map([[NAME, { kind: 'form', item: data }]]) };
}

const PAIR_OK: PairFixReading = { ok: true, pair: PAIR, basedOn: '1.0.0' };
const linkedBase = { [NAME]: [{ packageId: BASE, writable: false, form: { name: NAME, object: OBJECT, ...sharing(true) } }] };

function plan(places: StoredFormPlace[], ships: Record<string, ShippedForm[]> = linkedBase, over: Partial<StoredFormPlanInput> = {}) {
    return planStoredForms({
        places,
        installed: installedManifestsOf(undefined),
        shippedForms: (name) => ships[name] ?? [],
        shipsView: (name) => (ships[name] ?? []).map((s) => s.packageId),
        isWritable: (pkg) => pkg === PAIR,
        actionTargets: new Set(),
        pairFix: () => PAIR_OK,
        sealedFormShippers: () => [],
        servedToday: () => true,
        objectHasFieldGroups: () => true,
        unreadable: [],
        ...over,
    });
}

const written = (p: StoredFormAddressPlan, place: StoredFormPlace) =>
    plannedFormWrite(p as StoredFormAddressPlan & { outcome: 'move' | 'keep' }, place);

describe('[ADR-0159 D2] the ceremony writes a moved form without the old `data` binding', () => {
    // The 18.x Studio save of a showcase view: the container's named form carries `data`.
    const container = () => containerRow(OBJECT, {
        object: OBJECT,
        list: { type: 'grid', columns: ['name'], data: BINDING },
        formViews: { intake: { type: 'simple', data: BINDING, sections: [{ fields: [{ field: 'name' }] }], ...sharing(false) } },
    });

    it('the written row keeps no `data`, and the protocol-19 form schema accepts it (ablate: write the projected body as it is)', () => {
        const place = container();
        const census = plan([place]);
        const [move] = census.forms;
        expect(move).toMatchObject({ form: NAME, outcome: 'move', destination: { kind: 'pair_override', pair: PAIR } });
        const row = written(move!, place);
        expect(row?.key).toEqual({ type: 'form', name: NAME, packageId: PAIR });
        expect(Object.keys(row!.body).sort()).toEqual(['name', 'object', 'overrides', 'sections', 'sharing', 'type']);
        // The body as written otherwise: its switch-off included (D7-a).
        expect(row!.body.sharing).toEqual({ publicLink: `/forms/${SLUG}`, enabled: false, allowAnonymous: true });
        const parsed = FormSchema.safeParse(row!.body);
        expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
        expect(storedFormBodyRefusals(census.forms, [place])).toEqual([]);
    });

    it('a binding that is not a plain object binding is kept, and the census names it: the run would write a body the schema refuses', () => {
        const schemaBound = { provider: 'schema', schema: { type: 'object' } };
        expect(withoutPlainObjectBinding({ object: OBJECT, data: schemaBound })).toEqual({ object: OBJECT, data: schemaBound });
        // A binding to another object is not this form's binding either.
        expect(withoutPlainObjectBinding({ object: OBJECT, data: { provider: 'object', object: 'crm_other' } }))
            .toHaveProperty('data');
        const place = containerRow(OBJECT, {
            object: OBJECT,
            formViews: { intake: { type: 'simple', data: { ...schemaBound, object: OBJECT }, sections: [{ fields: [{ field: 'name' }] }], ...sharing(true) } },
        });
        const census = plan([place]);
        const refusals = storedFormBodyRefusals(census.forms, [place]);
        expect(refusals).toEqual([expect.objectContaining({ form: NAME, outcome: 'move', writes: true, path: '' })]);
        expect(refusals[0]!.message).toContain('data');
        // The action names the door of the row as it is stored, today.
        expect(refusals[0]!.action).toContain(`PUT /api/v1/meta/view/${OBJECT}`);
    });

    it('the report of a removed internal record form still writes out its body as it was stored', () => {
        const place = containerRow(OBJECT, { object: OBJECT, form: { type: 'simple', data: BINDING, sections: [{ fields: [{ field: 'name' }] }] } });
        expect(servedFormBody(place, `${OBJECT}.form`)).toMatchObject({ data: BINDING });
    });
});

describe('[ADR-0159 D3] a container stored under a name apart from its object', () => {
    it('its form is served as OBJECT.CONTAINER.KEY, which the form schema refuses: the census names it and the run would write nothing (ablate: no verdict on the body)', () => {
        const place = containerRow(`${OBJECT}_quick`, { object: OBJECT, form: { type: 'simple', sections: [{ fields: [{ field: 'name' }] }], ...sharing(true) } }, undefined, ownNameHost);
        const census = plan([place], {});
        const name = `${OBJECT}.${OBJECT}_quick.form`;
        expect(census.forms).toEqual([expect.objectContaining({ form: name, outcome: 'move', destination: { kind: 'environment_form' } })]);
        const refusals = storedFormBodyRefusals(census.forms, [place]);
        expect(refusals).toEqual([expect.objectContaining({ form: name, outcome: 'move', writes: true, path: 'name' })]);
        expect(storedFormBodyRefusalText(refusals)).toContain(`view "${OBJECT}_quick"`);
        // The action names the remedy that exists: no correction of the body renames the form.
        // Ablation: the generic action → the delete door and the `OBJECT.KEY` name are not named.
        expect(refusals[0]!.action).toContain(`DELETE /api/v1/meta/view/${OBJECT}_quick)`);
        expect(refusals[0]!.action).toContain(`'${OBJECT}.KEY'`);
    });

    it('a container bound to a package that does not own its object is the same class: named, and its delete door names its package', () => {
        const OTHER = 'com.other.app';
        const place = containerRow(`${OBJECT}_quick`, { object: OBJECT, form: { type: 'simple', sections: [{ fields: [{ field: 'name' }] }], ...sharing(true) } }, OTHER, ownNameHost);
        const census = plan([place], {});
        const name = `${OBJECT}.${OBJECT}_quick.form`;
        expect(census.forms.map((p) => [p.form, p.outcome])).toEqual([[name, 'move']]);
        const refusals = storedFormBodyRefusals(census.forms, [place]);
        expect(refusals).toEqual([expect.objectContaining({ form: name, writes: true, path: 'name' })]);
        expect(refusals[0]!.action).toContain(`DELETE /api/v1/meta/view/${OBJECT}_quick?package=${OTHER})`);
    });

    it('a container that also serves a list view is not deleted: the action saves it again without its forms, and names the list it keeps (ablate: always the delete route)', () => {
        const OTHER = 'com.other.app';
        const place = containerRow(`${OBJECT}_quick`, {
            object: OBJECT,
            listViews: { all: { type: 'grid', columns: ['name'] } },
            form: { type: 'simple', sections: [{ fields: [{ field: 'name' }] }], ...sharing(true) },
        }, OTHER, ownNameHost);
        const lists = [...place.holds].filter(([, h]) => h.kind === 'closed').map(([n]) => n);
        expect(lists).toHaveLength(1);
        const census = plan([place], {});
        const refusals = storedFormBodyRefusals(census.forms, [place]);
        expect(refusals).toEqual([expect.objectContaining({ form: `${OBJECT}.${OBJECT}_quick.form`, path: 'name' })]);
        const action = refusals[0]!.action;
        expect(action).not.toContain('DELETE ');
        expect(action).toContain(`PUT /api/v1/meta/view/${OBJECT}_quick?package=${OTHER} `);
        expect(action).toContain(`'${lists[0]}'`);
        expect(action).toContain(`'${OBJECT}.KEY'`);
    });
});

describe('[ADR-0159 D2] a stored `form` row the census keeps is judged as it is served', () => {
    it('a row a previous switch wrote with `data` is named, with the door of the package it is saved in (ablate: drop `?package=`)', () => {
        const place = formRow({ type: 'simple', data: BINDING, sections: [{ fields: [{ field: 'name' }] }], overrides: { package: BASE, basedOn: '1.0.0' } }, PAIR);
        const census = plan([place]);
        expect(census.forms).toEqual([expect.objectContaining({ form: NAME, outcome: 'keep' })]);
        const refusals = storedFormBodyRefusals(census.forms, [place]);
        expect(refusals).toEqual([expect.objectContaining({ form: NAME, outcome: 'keep', writes: false, path: '' })]);
        expect(refusals[0]!.action).toContain(`PUT /api/v1/meta/form/${NAME}?package=${PAIR}`);
    });

    it('CONTROL: a kept row the schema accepts is not named', () => {
        const place = formRow({ type: 'simple', sections: [{ fields: [{ field: 'name' }] }], overrides: { package: BASE, basedOn: '1.0.0' } }, PAIR);
        expect(storedFormBodyRefusals(plan([place]).forms, [place])).toEqual([]);
    });

    it('a kept row the run writes again to carry a withdrawal is written without its plain `data` binding', () => {
        const kept = formRow({ type: 'simple', data: BINDING, sections: [{ fields: [{ field: 'name' }] }], overrides: { package: BASE, basedOn: '1.0.0' }, ...sharing(true) }, PAIR);
        // A package-less row behind it that withdraws the form: the kept row takes its switch (D7-d).
        const behind = containerRow(OBJECT, { object: OBJECT, formViews: { intake: { type: 'simple', sections: [{ fields: [{ field: 'name' }] }], ...sharing(false) } } });
        const census = plan([kept, behind]);
        const keep = census.forms.find((p) => p.outcome === 'keep');
        expect(keep).toMatchObject({ carries: { slug: SLUG } });
        const row = written(keep!, kept);
        expect(row!.body).not.toHaveProperty('data');
        expect(row!.body.sharing).toMatchObject({ enabled: false });
        expect(storedFormBodyRefusals(census.forms, [kept, behind])).toEqual([]);
    });
});

describe('[#39393] `os migrate meta --stored` names the package door for a row served invalid', () => {
    const row = (packageId: string | null): StoredMigrationRow => ({
        id: `r_${packageId ?? 'none'}`, type: 'form', name: NAME, organizationId: null, packageId, state: 'active',
        outcome: 'skipped', notices: [], todos: [], servedInvalid: { path: '', message: 'Unrecognized key(s) on this form: data' },
    });
    const report = (rows: StoredMigrationRow[]): StoredMigrationReport => ({
        apply: false, protocol: '19.0.0', scanned: rows.length, canonical: 0, pending: 0, rewritten: 0, skipped: rows.length, failed: 0,
        servedInvalid: rows.length, rows, decisionModeReview: [], viewAllFieldsReview: [],
    });
    const fixLines = (rows: StoredMigrationRow[]) => formatStoredMigrationReport(report(rows)).filter((l) => l.trimStart().startsWith('fix:'));

    it('a row saved in a package: the fix line addresses it with `?package=` (ablate: drop it from the door)', () => {
        const [fix] = fixLines([row(PAIR)]);
        expect(fix).toContain(`PUT /api/v1/meta/form/${NAME}?package=${PAIR} `);
    });

    it('CONTROL: a package-less row is addressed without one', () => {
        const [fix] = fixLines([row(null)]);
        expect(fix).toContain(`PUT /api/v1/meta/form/${NAME} `);
        expect(fix).not.toContain('?package=');
    });
});
