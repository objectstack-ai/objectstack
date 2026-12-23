// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # The body a stored form is written with, and the verdict on it (ADR-0159 D2, D7)
 *
 * The stored-form ceremony (`protocol-stored-form-apply.ts`) writes each moved
 * form as a `form` row "with its body as written" (D7-a, D7-b): the projected
 * body, cleaned of the read's envelope. A projected body is the OLD shape's
 * body (`projectViewForms` lifts it unchanged and never parses it by
 * `FormSchema`), so it can carry what a `form` item refuses by name:
 *
 *  - **`data`, the old shapes' object binding.** A `form` item is bound by
 *    `object` alone (D2). Where `data` is a plain object binding that agrees
 *    with the form's `object` (`{ provider: 'object' }`, its `object` absent or
 *    equal), it says nothing `object` does not, and the move drops it, as the
 *    source conversion `view-forms-to-form-items` drops it from a stack
 *    ({@link withoutPlainObjectBinding}, the same test). Any other `data` is
 *    kept, and the verdict below refuses it.
 *  - **anything else the schema refuses**, such as a name whose prefix is not
 *    the form's `object` (D3): a container whose package is not the package
 *    that owns its object (package-less, a customization pair, any other
 *    package) serves each form its object's package does not ship under
 *    `OBJECT.CONTAINER.KEY` (the runtime door's own-name arm). The upgrade
 *    renames no form (ruled question 2), so such a form refuses the run, and
 *    its action names the remedy that exists: save the container again
 *    without its `form` and `formViews`, so the list views it serves stay
 *    where they are (delete it only when it serves no list view), then
 *    re-create each form as its own `OBJECT.KEY` item.
 *
 * ⛔ The ceremony never writes a row the `form` schema refuses: the runtime
 * would serve it `valid: false`, and the `form` save door refuses the same
 * body. {@link storedFormBodyRefusals} is the census's verdict on every body a
 * run would write, and on every stored `form` row the census keeps: the
 * switch command refuses to run while one stands, and its census is not green
 * over one. The verdict is the runtime's own (`servedInvalidVerdict`, the one
 * `os migrate meta --stored` asks), so nothing here is a second rule.
 *
 * Pure over what the census read: no I/O.
 */

import { PROJECTED_FORM_SOURCE_KEY } from '@objectstack/spec/ui';
import { containerRelease, correctedFormSteps, type StoredFormPlace, type StoredFormServing } from './protocol-form-reads.js';
import type { ShippedFormPair } from './protocol-shipped-form-pair.js';
import type { StoredFormAddress, StoredFormAddressPlan, StoredFormDestination, StoredFormRowRef } from './protocol-stored-form-migration.js';
import { servedInvalidVerdict } from './protocol-stored-view-selection.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** The stored row a reference names, among the places the census read. */
export function placeOfStoredForm(places: readonly StoredFormPlace[], ref: StoredFormRowRef): StoredFormPlace {
    const place = places.find((p) => p.entry.type === ref.type && p.entry.name === ref.name
        && p.packageId === ref.packageId && p.grain === ref.grain && p.holds.has(ref.form));
    if (place === undefined) {
        throw new Error(`The stored ${ref.type} row '${ref.name}' the plan for '${ref.form}' names was not found again; nothing was written.`);
    }
    return place;
}

/**
 * [ADR-0159 D2] `body` without its `data` key where that key is a plain
 * object binding that agrees with `body.object`: the test the source
 * conversion `view-forms-to-form-items` applies before it moves a form. A
 * body without `data`, or with any other `data`, is returned as it is.
 */
export function withoutPlainObjectBinding(body: Record<string, unknown>): Record<string, unknown> {
    const data = body.data;
    if (data === undefined) return body;
    const plain = isRecord(data)
        && data.provider === 'object'
        && (data.object === undefined || data.object === body.object)
        && Object.keys(data).every((k) => k === 'provider' || k === 'object');
    if (!plain) return body;
    const { data: _binding, ...rest } = body;
    return rest;
}

/**
 * The form body a row holds at `form`, as the read serves it, cleaned of the
 * read's envelope: the projection's source marker, and the provenance a
 * container's expansion wears from the package that ships the container
 * (`_packageId`, `_packageVersion`, `_provenance`). The destination row's
 * package is its own provenance; a base's stamp written into a pair's or a
 * package-less row would read as that base's shipped code. A plain `data`
 * object binding goes too ({@link withoutPlainObjectBinding}).
 */
export function movedFormBody(place: StoredFormPlace, form: string): Record<string, unknown> {
    return withoutPlainObjectBinding(servedFormBody(place, form));
}

/**
 * The form body a row holds at `form`, as the read serves it, cleaned of the
 * read's envelope only: what the report of a removed internal record form
 * writes out, as it was stored.
 */
export function servedFormBody(place: StoredFormPlace, form: string): Record<string, unknown> {
    const holding = place.holds.get(form);
    if (holding?.kind !== 'form') throw new Error(`The stored ${place.entry.type} row '${place.entry.name}' holds no form at '${form}'.`);
    const {
        _packageId: _pkg, _packageVersion: _version, _provenance: _prov,
        [PROJECTED_FORM_SOURCE_KEY]: _source, ...body
    } = holding.item as Record<string, unknown>;
    return { ...body, name: form };
}

/** A stored `form` row's own body, as the ceremony writes it again to carry a withdrawal (D7-d). */
export function keptFormBody(place: StoredFormPlace): Record<string, unknown> {
    const { _packageId: _pkg, ...stored } = place.entry.data as Record<string, unknown>;
    return withoutPlainObjectBinding(stored);
}

/** A stored row the ceremony writes, by its key. */
export interface StoredFormRowKey {
    readonly type: string;
    readonly name: string;
    readonly packageId?: string;
}

/** The row a destination is, and the body written there. */
export function destinationRow(
    destination: StoredFormDestination,
    form: string,
    body: Record<string, unknown>,
): { key: StoredFormRowKey; packageId: string | null; body: Record<string, unknown> } {
    const { overrides: _declared, ...undeclared } = body;
    switch (destination.kind) {
        case 'pair_override':
            return {
                key: { type: 'form', name: form, packageId: destination.pair },
                packageId: destination.pair,
                body: { ...undeclared, overrides: { package: destination.base, basedOn: destination.basedOn } },
            };
        case 'pair_form':
            // [maintainer ruling 7250977204] The pair's own item: no `overrides`.
            return { key: { type: 'form', name: form, packageId: destination.pair }, packageId: destination.pair, body: undeclared };
        case 'package_form':
            return { key: { type: 'form', name: form, packageId: destination.packageId }, packageId: destination.packageId, body: undeclared };
        case 'environment_form':
            return { key: { type: 'form', name: form }, packageId: null, body: undeclared };
    }
}

/** The body with its `sharing` switched off, its link kept (the carried withdrawal, D7-d). */
export function switchedOff(body: Record<string, unknown>): Record<string, unknown> {
    return { ...body, sharing: { ...(isRecord(body.sharing) ? body.sharing : {}), enabled: false } };
}

/**
 * The row a plan writes, and its body: the served body ({@link movedFormBody}
 * for a move, {@link keptFormBody} for a kept row), the carried withdrawal
 * switched off on it, at its destination. `undefined` for a kept row that
 * carries nothing: the run does not write it.
 */
export function plannedFormWrite(
    plan: StoredFormAddressPlan & { outcome: 'keep' | 'move' },
    place: StoredFormPlace,
): ReturnType<typeof destinationRow> | undefined {
    if (plan.outcome === 'keep' && plan.carries === undefined) return undefined;
    const body = plan.outcome === 'move' ? movedFormBody(place, plan.form) : keptFormBody(place);
    return destinationRow(plan.destination, plan.form, plan.carries !== undefined ? switchedOff(body) : body);
}

/** A body the `form` schema refuses: one the run would write, or a stored `form` row the census keeps. */
export interface StoredFormBodyRefusal {
    readonly form: string;
    readonly address: StoredFormAddress;
    /** `move`: the body a move would write; `keep`: a stored `form` row the census keeps, served invalid today unless the run writes it. */
    readonly outcome: 'move' | 'keep';
    /** Whether the run would write this body (a move, or a kept row that takes a withdrawal): the run then writes nothing at all. */
    readonly writes: boolean;
    /** The stored row whose body it is. */
    readonly row: StoredFormRowRef;
    /** Where the schema refuses the body (`''` for the root). */
    readonly path: string;
    /** The schema's own message for that site. */
    readonly message: string;
    /** What to do, naming the door and the package the row is saved in. */
    readonly action: string;
}

/** The metadata door of a row, with the package it is saved in: the save door addresses a package's row only by `?package=`. */
function doorOf(type: string, name: string, packageId: string | undefined): string {
    return `PUT /api/v1/meta/${type}/${name}${packageId !== undefined ? `?package=${packageId}` : ''}`;
}

function actionFor(
    plan: StoredFormAddressPlan & { outcome: 'move' | 'keep' }, path: string, object: unknown, lists: readonly string[],
    serving: StoredFormServing, readOnly: boolean, shipped: ShippedFormPair | undefined,
): string {
    const row = plan.served;
    if (plan.outcome === 'keep' && row.type === 'form') {
        return `Save the form again with a body the schema accepts, in Studio or with ${doorOf('form', row.name, row.packageId)} `
            + 'carrying the corrected body, then run this command again.';
    }
    if (path === 'name' && row.type === 'view' && row.grain === 'expansion' && typeof object === 'string' && object !== '') {
        // [ADR-0159 D3; ruled question 2] A container whose package is not the one that owns its
        // object (package-less, a customization pair, any other package) serves a form its object's
        // package does not ship as `OBJECT.CONTAINER.KEY`: the runtime door's own-name arm. The
        // upgrade renames no form, and no correction of the body, nor a re-save of the container in
        // another package that does not own the object, gives it a name the rule accepts. A
        // container also serves list views (`listViews`, `list`), which the remedy must keep: it is
        // deleted only when it holds none.
        // The forms are written first, so a refused save loses nothing. A form's public link is held by
        // the container while it holds the form (`FORM_ADDRESS_TAKEN` on protocol 19), so it follows last.
        const release = containerRelease({ ...row, readOnly }, lists.length > 0, ` ${lists.map((l) => `'${l}'`).join(', ')}`);
        return `The upgrade writes nothing while this form stands, and it renames no form. On the release you are running, `
            + `keep a copy of the container's body, then save each of its forms as its own form named '${object}.KEY' (in Studio, a new `
            + `form on '${object}'), without its \`sharing\` where that names a public link: the container holds that address for now. `
            + `Once every form is saved, ${release}; save each form that had a public link again with its \`sharing\`; `
            + `point anything that opened '${plan.form}' at the new name; then run this command again.`;
    }
    // [#42820] A `view` row's form, refused for its body or, on an item, for its name. Protocol 19's view
    // door takes no form back, corrected or not, so its steps go through the `form` door.
    const steps = correctedFormSteps({
        name: row.name,
        ...(row.packageId !== undefined ? { packageId: row.packageId, readOnly } : {}),
        ...(shipped !== undefined ? { shipped } : {}),
        holds: row.grain === 'expansion' ? 'container' : 'item',
        ...(typeof object === 'string' && object !== '' ? { object } : {}),
        lists: lists.length > 0,
        renames: row.grain === 'item' && path === 'name',
        correction: 'corrected as the message above says',
        correctionInPlace: 'the form corrected as the message above says',
    }, serving);
    return `The upgrade writes nothing while this body stands. Write the corrected form before you delete anything: ${steps}`;
}

/** The list views a stored row serves (a container's `listViews` and `list` members), by the names the read serves them as. */
function listsOf(place: StoredFormPlace): string[] {
    return [...place.holds].filter(([, h]) => h.kind === 'closed' && h.reason === 'list').map(([name]) => name);
}

/**
 * [ADR-0159 D2, D7] The verdict of the `form` schema on every body the census
 * plans to write (a move's, and a kept row's that takes a withdrawal) and on
 * every stored `form` row it keeps: one entry per refused body, in plan order.
 * A row planned at several addresses is named once. `serving`: what the
 * caller knows of the server that will take each printed action.
 * `readOnly`: whether a row's package takes no save, which decides how a
 * container keeps its list views; without it, every package is taken to take one.
 * `shippedForm`: the pair a corrected form of a name goes into where an
 * installed package ships that name (`shippedFormPairOf`).
 */
export function storedFormBodyRefusals(
    forms: readonly StoredFormAddressPlan[],
    places: readonly StoredFormPlace[],
    serving: StoredFormServing = 'unknown',
    readOnly: (row: StoredFormRowRef) => boolean = () => false,
    shippedForm: (name: string) => ShippedFormPair | undefined = () => undefined,
): StoredFormBodyRefusal[] {
    const out: StoredFormBodyRefusal[] = [];
    const seen = new Set<string>();
    for (const plan of forms) {
        if (plan.outcome !== 'move' && plan.outcome !== 'keep') continue;
        const row = plan.served;
        const key = `${row.type}\u0000${row.name}\u0000${row.packageId ?? ''}\u0000${row.form}`;
        if (seen.has(key)) continue;
        const place = placeOfStoredForm(places, row);
        // The body the run writes at its destination; a kept row it does not
        // write is judged as it is stored, the body the runtime serves.
        const planned = plannedFormWrite(plan, place);
        const body = planned?.body ?? place.entry.data;
        const verdict = servedInvalidVerdict('form', body);
        if (verdict === undefined) continue;
        seen.add(key);
        out.push({
            form: plan.form,
            address: plan.address,
            outcome: plan.outcome,
            writes: planned !== undefined,
            row,
            path: verdict.path,
            message: verdict.message,
            action: actionFor(plan, verdict.path, (body as Record<string, unknown> | undefined)?.object, listsOf(place),
                serving, readOnly(row), shippedForm(row.name)),
        });
    }
    return out;
}

/** One refused body, as the switch command and the census name it: the row, the site, the schema's words and the action. */
export function storedFormBodyRefusalLine(refusal: StoredFormBodyRefusal): string {
    const row = refusal.row;
    const where = row.packageId !== undefined ? `package '${row.packageId}'` : 'no package';
    const member = row.name !== row.form ? ` (member '${row.form}')` : '';
    const what = refusal.writes ? `written as the form '${refusal.form}', it would be` : `the form '${refusal.form}' is`;
    return `${row.type} "${row.name}"${member}, ${where} — ${what} refused by the protocol-19 form schema at `
        + `${refusal.path || '(root)'}: ${refusal.message} ${refusal.action}`;
}

/** The refusal of a run that would write a body the `form` schema refuses: nothing is written. */
export function storedFormBodyRefusalText(refused: readonly StoredFormBodyRefusal[]): string {
    return `The stored-form upgrade refuses to run: ${refused.length} form(s) it would write are refused by the protocol-19 `
        + 'form schema, so the runtime would serve each one invalid. Nothing was written. '
        + refused.map(storedFormBodyRefusalLine).join(' ');
}
