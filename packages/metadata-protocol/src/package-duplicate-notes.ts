// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43598, #43631, #43947, #44525] What `duplicatePackage` changes in a copied item because the copy
 * stands beside its original, and how the answer says so.
 *
 *  - {@link withoutPublicLink} — a public form's address belongs to one form
 *    of the deployment (ADR-0159, ruled question 3), so the copy of a form that
 *    names one does not carry it. The original keeps it; the copy is reachable
 *    at no public address until its author gives it one. Judged on the link
 *    alone, never on whether the form is switched on: a form holds its address
 *    switched on or off, so a copy that kept the link of a switched-off form
 *    would leave the original refused when it is switched on again.
 *  - {@link switchedOffWebhook} — a copied webhook names the original's
 *    receiver, so switched on it would send the copy's test records there from
 *    the first save. It arrives switched off, and its author switches it on.
 *  - {@link switchedOffFlow} — a copied flow that starts by itself, on a record
 *    or on a schedule, would run beside the original's: on every record of an
 *    object the copy does not rename, and at every due time. It arrives
 *    switched off, whatever its steps do, and its author switches it on.
 *  - {@link switchedOffJob} — a copied job would run on its schedule beside the
 *    original's from the moment it is saved. It arrives switched off, whatever
 *    it runs, and its author switches it on.
 *  - {@link copiedAppNaming} — a package is named by its app (ADR-0084,
 *    amendment of 2026-11-26, item 2). The one app of a copy takes the name the
 *    caller gave the copy; a copied translation gives up its label for that
 *    app, or it would answer the original's name in that language.
 *
 *  - {@link withUniqueRuleNotes} — a copy can write over an object that holds
 *    records already: a second copy over the first, or a table an earlier
 *    package left behind. Where those records repeat a value the copied item
 *    declares unique, the database cannot build the index. Nothing in the body
 *    is changed; the answer names the rule.
 *
 * {@link besideOriginal} is the one door to the first four. Each answers new
 * bodies and leaves what it was handed as it was. Its note has no label yet:
 * {@link labelledAsSaved} adds the one the item has in the copy.
 *
 * [#43630] An unmanaged install copies a package beside whatever the
 * deployment holds, not beside one original, so it does not remove every
 * link: {@link withoutHeldPublicLinks} removes a form's link only where
 * another form already holds the address, as {@link heldPublicFormSlugs}
 * reads them before the first save, and says so with the same note.
 */

import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { resolveFlowTriggerKind } from '@objectstack/spec/automation';
import { pluralToSingular } from '@objectstack/spec/shared';
import { readEffectiveForms, type FormReadHost } from './protocol-form-reads.js';
import { formHeldSlug } from './protocol-form-writes.js';
import { uniqueRulesNotInForce } from './protocol-write-face.js';

/** One entry of the duplicate answer's `notes[]`. */
export type DuplicatePackageNote = NonNullable<DuplicatePackageResponse['notes']>[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** A copied item as it is handed to a judge below: its type as stored, singular or plural, and its name in the copy. */
interface CopiedItem { type: string; name: string; body: unknown }
/** The body to store in place of the source's, and what the answer says of it, its label apart ({@link labelledAsSaved}). */
interface ChangedCopy { body: Record<string, unknown>; note: Omit<DuplicatePackageNote, 'label'> }

/**
 * What the copy changes in an item because its original stands beside it, and
 * the note that says so; `undefined` when the item is copied as it is.
 */
export function besideOriginal(item: CopiedItem): ChangedCopy | undefined {
    return withoutPublicLink(item) ?? switchedOffWebhook(item) ?? switchedOffFlow(item) ?? switchedOffJob(item);
}

/**
 * The note with the label the item has in the copy, read from the body the copy
 * is saved with. Never from the source's: the rename follows an object's name
 * into any text, a title included, so the copy can have another one (#44358).
 *
 * A form is known by its `title`, and by its `label` where it has none. A note
 * of an item that has neither carries no label.
 */
export function labelledAsSaved(note: ChangedCopy['note'], saved: unknown): DuplicatePackageNote {
    if (!isRecord(saved)) return note;
    const label = ((pluralToSingular(note.type) === 'form' && saved.title) || saved.label) as DuplicatePackageNote['label'];
    return label ? { ...note, label } : note;
}

/**
 * The body of a copied form without its public link, and the note that says
 * so; `undefined` when the item is no form, or names no link.
 *
 * Only `publicLink` goes. `enabled` and `allowAnonymous` stay as authored: the
 * anonymous intake needs all three, so without the link nothing is open, and
 * giving the form a new link is the one step that opens it again.
 */
export function withoutPublicLink(item: CopiedItem): ChangedCopy | undefined {
    if (pluralToSingular(item.type) !== 'form' || !isRecord(item.body) || !isRecord(item.body.sharing)) return undefined;
    const { publicLink, ...sharing } = item.body.sharing;
    if (typeof publicLink !== 'string' || publicLink === '') return undefined;
    return {
        body: { ...item.body, sharing },
        note: {
            type: item.type,
            name: item.name,
            code: 'form_public_link_removed',
            publicLink,
        },
    };
}

/**
 * The body of a copied webhook switched off, and the note that says so;
 * `undefined` when the item is no webhook, or already says it is off.
 *
 * Judged on the body alone, where an absent `isActive` is on (the schema's
 * default). A switch of the original in the activation ledger is not read: it
 * is kept under the original's package and switches no other package's webhook
 * (ADR-0150 D4). The copy's own switch in that ledger decides where it holds a
 * choice, and the copy's body otherwise. The note leaves the `url` out, which
 * can carry a token.
 */
export function switchedOffWebhook(item: CopiedItem): ChangedCopy | undefined {
    if (pluralToSingular(item.type) !== 'webhook' || !isRecord(item.body) || item.body.isActive === false) return undefined;
    return {
        body: { ...item.body, isActive: false },
        note: { type: item.type, name: item.name, code: 'webhook_switched_off' },
    };
}

/**
 * The body of a copied flow switched off, and the note that says so;
 * `undefined` when the item is no flow, starts only when it is called, or
 * already says it is off.
 *
 * Which flows start by themselves is {@link resolveFlowTriggerKind}'s answer,
 * the one the engine binds a flow by, so every spelling the engine arms is
 * covered and none is listed here. Of its kinds only `api` waits for a caller
 * (an inbound post); a kind added later arrives off. Nothing here reads what
 * the flow does (ruled on #43947).
 *
 * `obsolete` is the off that "New similar" gives its copy and Studio's switch
 * writes. A `draft` flow is armed like an `active` one, so it is switched off
 * and noted too; `obsolete` and `invalid` are off already.
 */
export function switchedOffFlow(item: CopiedItem): ChangedCopy | undefined {
    if (pluralToSingular(item.type) !== 'flow' || !isRecord(item.body)) return undefined;
    if (item.body.status === 'obsolete' || item.body.status === 'invalid') return undefined;
    const kind = resolveFlowTriggerKind(item.body);
    if (kind === undefined || kind === 'api') return undefined;
    return {
        body: { ...item.body, status: 'obsolete' },
        note: { type: item.type, name: item.name, code: 'flow_switched_off' }, // adr0112-ok: D6c the kind of a note in a 200 answer, not an error.code
    };
}

/**
 * The body of a copied job switched off, and the note that says so;
 * `undefined` when the item is no job, or already says it is off.
 *
 * An absent `enabled` is on (the schema's default). Which run form the job has
 * is not read (ruled on #44525): the store takes a `pull` alone today, and a
 * form it takes later arrives off as well.
 */
export function switchedOffJob(item: CopiedItem): ChangedCopy | undefined {
    if (pluralToSingular(item.type) !== 'job' || !isRecord(item.body) || item.body.enabled === false) return undefined;
    return {
        body: { ...item.body, enabled: false },
        note: { type: item.type, name: item.name, code: 'job_switched_off' },
    };
}

/**
 * How the copy's app is named: a function that answers the body to store for a
 * copied item, the same body when naming does not touch it.
 *
 * Names nothing when the caller gave no name, or when the source holds no app
 * or several: which of several apps the name is for is not this door's to say.
 */
export function copiedAppNaming(plan: {
    rows: ReadonlyArray<{ type?: unknown; name?: unknown }>;
    targetName: string | undefined;
    copyName: (type: string, name: string) => string;
}): (type: string, name: string, body: unknown) => unknown {
    const apps = plan.rows.filter((row) => pluralToSingular(String(row?.type)) === 'app' && typeof row?.name === 'string');
    const { targetName } = plan;
    if (!targetName || apps.length !== 1) return (_type, _name, body) => body;
    const appName = plan.copyName(String(apps[0]!.type), apps[0]!.name as string);
    return (type, name, body) => {
        if (!isRecord(body)) return body;
        const singular = pluralToSingular(type);
        if (singular === 'app' && name === appName) return { ...body, label: targetName };
        if (singular === 'translation' && isRecord(body.apps) && isRecord(body.apps[appName])) {
            const { label: _original, ...rest } = body.apps[appName];
            return { ...body, apps: { ...body.apps, [appName]: rest } };
        }
        return body;
    };
}

/**
 * [#43630, ADR-0159 ruled question 3] Every public address a form of the
 * deployment holds, as the slug its link names.
 *
 * The occupancy the save door's own refusal judges (`formAddressClashRefusal`):
 * the same identification read of the `form` type, the forms of stored
 * old-shape rows included, and the same rule that a form holds an address
 * while its link names it, switched on or off. Asked once, before an install
 * writes anything.
 */
export async function heldPublicFormSlugs(host: FormReadHost): Promise<Set<string>> {
    const forms = await readEffectiveForms(host, { type: 'form' }, 'execution', 'before-the-switch');
    const held = new Set<string>();
    for (const form of forms) {
        const slug = formHeldSlug(form);
        if (slug !== undefined) held.add(slug);
    }
    return held;
}

/**
 * [#43630] The items of an unmanaged install with the public link removed from
 * every form whose address is already held, and the notes that name them.
 *
 * Judged in the order the items are written: an address is held when the
 * deployment holds it, or when an earlier form of these items keeps it. So of a
 * package's own two forms over one free address, the first written keeps the
 * link and the second arrives without it, whatever their switches say. A form
 * is judged on its link alone, switched on or off, because a switched-off form
 * that kept the link would hold the address and leave its holder refused when
 * it is switched on again. A form whose address is free keeps its link.
 *
 * `readHeld` answers the addresses the deployment holds; it is asked only
 * when a form of the items names a link, so an install with none reads
 * nothing more. Returns the items in their order, a changed item as a new
 * object; the items handed in are left as they were.
 */
export async function withoutHeldPublicLinks<T extends { type: string; name: string; item: unknown }>(
    items: readonly T[],
    readHeld: () => Promise<ReadonlySet<string>>,
): Promise<{ items: T[]; notes: DuplicatePackageNote[] }> {
    const linked = items.some((entry) => pluralToSingular(entry.type) === 'form' && formHeldSlug(entry.item) !== undefined);
    if (!linked) return { items: [...items], notes: [] };
    const taken = new Set(await readHeld());
    const notes: DuplicatePackageNote[] = [];
    const out = items.map((entry) => {
        if (pluralToSingular(entry.type) !== 'form') return entry;
        const slug = formHeldSlug(entry.item);
        if (slug === undefined) return entry;
        if (!taken.has(slug)) {
            taken.add(slug);
            return entry;
        }
        const changed = withoutPublicLink({ type: entry.type, name: entry.name, body: entry.item });
        if (changed === undefined) return entry;
        notes.push(labelledAsSaved(changed.note, changed.body));
        return { ...entry, item: changed.body };
    });
    return { items: out, notes };
}

/** What {@link withUniqueRuleNotes} reads of the registry: each layer of an object, by the package that declares it. */
interface ObjectLayerReads {
    getObject?(name: string): unknown;
    getObjectContributors?(name: string): ReadonlyArray<{ packageId?: string; ownership?: string; definition?: unknown }>;
}

/**
 * The duplicate's answer with one `unique_rule_not_in_force` note more per
 * unique rule the copy declares and the database does not keep, because stored
 * records repeat the key; the answer as it was when there is none.
 *
 * Asked once the whole copy is in, so the schema sync of each copied object has
 * run, and only of what stands in `copied`. Judged on the target package's own
 * layer of the object: a rule another package declares on it is not the copy's.
 * A package can extend its own object and then holds two layers of it, so the
 * layer is picked by the kind of the copied item as well.
 * The reading is the install door's ({@link uniqueRulesNotInForce}): counts,
 * never a value, and ⛔ nothing is counted here. A reading that fails never
 * fails the copy, which is made by then: it is said in the log.
 */
export async function withUniqueRuleNotes<T extends Pick<DuplicatePackageResponse, 'targetPackageId' | 'copied' | 'notes'>>(
    engine: unknown,
    answer: T,
): Promise<T> {
    const registry = (engine as { registry?: ObjectLayerReads } | undefined)?.registry;
    const notes: DuplicatePackageNote[] = [];
    for (const { type, name } of answer.copied) {
        const singular = pluralToSingular(type);
        if (singular !== 'object' && singular !== 'object_extension') continue;
        try {
            const declaration = registry?.getObjectContributors?.(name)
                .find((layer) => layer.packageId === answer.targetPackageId
                    && (layer.ownership === 'extend') === (singular === 'object_extension'))?.definition;
            const rules = await uniqueRulesNotInForce(engine, name, declaration);
            if (rules.length === 0) continue;
            const served = registry?.getObject?.(name);
            const label = labelOf(served);
            for (const { field, message } of rules) {
                const fieldLabel = field === undefined ? undefined : labelOf(isRecord(served) && isRecord(served.fields) ? served.fields[field] : undefined);
                notes.push({
                    type,
                    name,
                    ...(label ? { label } : {}),
                    code: 'unique_rule_not_in_force', // adr0112-ok: D6c the kind of a note in a 200 answer, not an error.code
                    uniqueRule: { ...(field !== undefined ? { field } : {}), ...(fieldLabel ? { label: fieldLabel } : {}), message },
                });
            }
        } catch (error) {
            console.warn(
                `[protocol.duplicatePackage] copied into '${answer.targetPackageId}': whether the unique rules of '${name}' are in `
                + `force could not be read: ${(error as { message?: string } | null)?.message ?? String(error)}`,
            );
        }
    }
    for (const { uniqueRule } of notes) {
        console.warn(`[protocol.duplicatePackage] copied into '${answer.targetPackageId}': ${uniqueRule?.message}`);
    }
    return notes.length === 0 ? answer : { ...answer, notes: [...(answer.notes ?? []), ...notes] };
}

const labelOf = (item: unknown): DuplicatePackageNote['label'] =>
    (isRecord(item) && item.label ? item.label : undefined) as DuplicatePackageNote['label'];
