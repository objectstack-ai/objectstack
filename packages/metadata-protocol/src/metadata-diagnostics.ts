// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Load-time metadata diagnostics.
 *
 * Decorates metadata documents read from `getMetaItems()` /
 * `getMetaItem()` with a `_diagnostics` envelope so Studio (and any
 * other consumer) can render validity badges, inline field errors, and
 * governance dashboards without having to re-implement spec validation
 * on the client.
 *
 * Single source of truth: the same {@link getMetadataTypeSchema} that
 * the save path (`protocol.saveMetaItem` →
 * `resolveOverlaySchema().safeParse()`) and the JSON-Schema emitter
 * (`getMetaTypes() → entries[].schema`) already consult. Adding a new
 * metadata type's Zod schema in one place automatically wires it up
 * for read-time diagnostics, write-time validation, **and** Studio's
 * form renderer.
 *
 * Wire shape (`_diagnostics`) intentionally mirrors the existing
 * {@link MetadataValidationResult} type from
 * `@objectstack/spec/kernel` so consumers can share one type alias
 * across the validate / write / read surfaces.
 */

import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { getMetadataTypeSchema, stripReadDecorations } from '@objectstack/spec/kernel';
import type { MetadataValidationResult } from '@objectstack/spec/kernel';
import { pluralToSingular } from '@objectstack/spec/shared';
import { isViewFilterFieldReference, isViewFilterOrGroup } from '@objectstack/spec/ui';
// [#5598] The READ path's share of the #5364 expansion. `zodIssuesToMetadataIssues`
// is the ONE ranking this package speaks; the save path's 422 calls the same
// function, so a document's verdict cannot depend on whether it was being saved
// or being opened. See the note above the `.safeParse()` below.
import { zodIssuesToMetadataIssues } from './protocol.js';
// [#8154] The per-type credential redactor seam (`@objectstack/spec/kernel`,
// landed by #8300). Composed into `decorateMetadataItem` below — see the
// ordering note there for why it is not applied per read exit.
import { redactMetadataItem } from './metadata-redaction.js';
import { webhookFindingsAsDraftWarnings, withWebhookCompletenessFindings } from './webhook-completeness-diagnostics.js';
import { storedFlowVerdictBody } from './protocol-flow-save-replay.js';
// [#26707] The snapshot key a write type's findings are spelled under — the
// runtime gate's own answer, so the publish verdict below is re-spelled
// against the same prefix the gate wrote it with.
import { stackKeyForType } from '@objectstack/lint/runtime';
// [#26886] The resolution's mark on options it derived from a shared picklist.
import { isResolvedPicklistOptions } from '@objectstack/metadata-core';
import { SYNC_PROVENANCE_COLUMNS, SYNC_PROVENANCE_FIELD_DEFS, isInjectedColumnDefinition } from '@objectstack/spec/data';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';

/**
 * Re-export the canonical validation-result type so callers in this
 * package don't need to dual-import from `@objectstack/spec/kernel`.
 */
export type MetadataDiagnostics = MetadataValidationResult;

// ---------------------------------------------------------------------------
// [#25783] The verdict memo
// ---------------------------------------------------------------------------
//
// Every served metadata read decorates every item it answers, and the
// decoration is a full `safeParse` of the item's type schema: measured at
// 60 ms of an 86 ms `GET /meta/object` over 108 objects, re-run on every
// read although the documents had not changed. So a verdict is remembered by
// WHAT WAS PARSED, never by where the document came from:
//
//  - **The schema object.** One memo per schema, held weakly, so a
//    `registerMetadataTypeSchema()` replacement starts from nothing and the
//    verdicts of a schema nobody holds any more are collected with it.
//  - **The document's content.** A SHA-256 of an encoding that tells apart
//    everything the parse can tell apart. A plain JSON document (the stored
//    rows, every HTTP body) is its `JSON.stringify`; one that holds
//    `undefined` — a strict schema refuses an undeclared key whose value is
//    `undefined`, and `JSON.stringify` drops that key — is spelled by
//    {@link encodeWithUndefined}. A document holding anything else (a
//    function, a class instance, a non-finite number, `-0`, a nesting
//    deeper than {@link KEYABLE_DEPTH}) has no faithful key and is parsed
//    every time, as before.
//
// Nothing else is an input: a schema's refinements read only the document
// and the spec's own constants (the node-config contract maps are fixed at
// first build), and no code path installs a global zod error map.
//
// ⛔ Not a cache of any read's ANSWER. The one cache of a merged answer is
// the compile cache (`meta-compile-cache.ts`, ADR-0156), retired by every
// source's change counter; this memo sits below every merge, on a pure
// function of its own input, so a metadata change is a different document
// and a different key.
//
// The cached verdict never leaves this module: each caller gets its own copy
// ({@link copyDiagnostics}), so a caller that edits the verdict it was handed
// edits nobody else's. Bounded per schema ({@link VERDICTS_PER_SCHEMA},
// least-recently-used first out); an evicted verdict is recomputed, never
// served stale.

/** How many verdicts one schema keeps before the least recently used goes. */
const VERDICTS_PER_SCHEMA = 4096;
/** Nesting past this depth is not keyed (a cycle would otherwise never end). */
const KEYABLE_DEPTH = 256;

const VERDICTS_BY_SCHEMA = new WeakMap<object, Map<string, MetadataDiagnostics>>();

/** `json`: `JSON.stringify` is faithful · `undefined`: faithful once `undefined` is spelled · `none`: no key. */
type KeyableShape = 'json' | 'undefined' | 'none';

function keyableShape(value: unknown, depth: number): KeyableShape {
    if (value === null) return 'json';
    switch (typeof value) {
        case 'string':
        case 'boolean':
            return 'json';
        case 'number':
            return Number.isFinite(value) && !Object.is(value, -0) ? 'json' : 'none';
        case 'undefined':
            return 'undefined';
        case 'object':
            break;
        default:
            return 'none';
    }
    if (depth >= KEYABLE_DEPTH) return 'none';
    let shape: KeyableShape = 'json';
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
            const inner = keyableShape(value[i], depth + 1);
            if (inner === 'none') return 'none';
            if (inner === 'undefined') shape = 'undefined';
        }
        return shape;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return 'none';
    for (const key in value as Record<string, unknown>) {
        const inner = keyableShape((value as Record<string, unknown>)[key], depth + 1);
        if (inner === 'none') return 'none';
        if (inner === 'undefined') shape = 'undefined';
    }
    return shape;
}

/**
 * The encoding of a document {@link keyableShape} answered `undefined` for:
 * JSON's, with `undefined` spelled `u` wherever it stands, an array hole
 * included (the parse reads a hole as `undefined`).
 */
function encodeWithUndefined(value: unknown): string {
    if (value === undefined) return 'u';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
        let out = '[';
        for (let i = 0; i < value.length; i++) out += (i ? ',' : '') + encodeWithUndefined(value[i]);
        return out + ']';
    }
    let out = '{';
    let first = true;
    for (const key in value as Record<string, unknown>) {
        out += (first ? '' : ',') + JSON.stringify(key) + ':' + encodeWithUndefined((value as Record<string, unknown>)[key]);
        first = false;
    }
    return out + '}';
}

/** The memo key of a document, or `undefined` when it has no faithful one. */
function contentKey(document: unknown): string | undefined {
    const shape = keyableShape(document, 0);
    if (shape === 'none') return undefined;
    // The two encodings are told apart by their first character, so no
    // document's JSON can be another document's `undefined` spelling.
    const encoded = shape === 'json' ? `j${JSON.stringify(document)}` : `u${encodeWithUndefined(document)}`;
    return createHash('sha256').update(encoded).digest('base64');
}

/**
 * A caller's own copy of a verdict, key for key and in the same order: its
 * lists are flat lists of flat entries, so copying each entry copies it all.
 */
function copyDiagnostics(verdict: MetadataDiagnostics): MetadataDiagnostics {
    const copy: MetadataDiagnostics = { ...verdict };
    if (verdict.errors) copy.errors = verdict.errors.map((entry) => ({ ...entry }));
    if (verdict.warnings) copy.warnings = verdict.warnings.map((entry) => ({ ...entry }));
    return copy;
}

// ---------------------------------------------------------------------------
// [#26886] Options the runtime resolved from a shared picklist
// ---------------------------------------------------------------------------
//
// A field authors `picklist: '<name>'` and no `options`; every object read
// serves it with the list's options written beside `picklist` (the registry's
// picklist resolution, `PicklistServedFieldSchema`). Diagnostics judge what the
// author wrote, so the field schema's rule that refuses `picklist` and
// `options` together must not read the copy the runtime wrote: it flagged
// every picklist-bound field of every app.
//
// The resolution therefore MARKS the options array it derived
// (`markResolvedPicklistOptions`, `@objectstack/metadata-core`), and only a
// marked array is left out here. A field that authored its own `options`
// beside `picklist` arrives unmarked and is still flagged, with the same
// message and severity. The mark is a non-enumerable property, so it is no
// part of the memo key either: the key is the content of the candidate the
// mark has already shaped.

function withoutResolvedOptions(field: unknown): unknown {
    if (!field || typeof field !== 'object') return field;
    const { picklist, options } = field as { picklist?: unknown; options?: unknown };
    if (typeof picklist !== 'string' || !isResolvedPicklistOptions(options)) return field;
    const { options: _resolved, ...authored } = field as Record<string, unknown>;
    return authored;
}

/**
 * A document with the resolved `options` left out of every picklist-bound
 * field of its name-keyed `fields` (the only spelling the object schema
 * accepts). By reference when no field carries resolved options.
 */
function withoutResolvedPicklistOptions(document: unknown): unknown {
    if (!document || typeof document !== 'object') return document;
    const fields = (document as { fields?: unknown }).fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return document;
    let next: Record<string, unknown> | undefined;
    for (const [name, field] of Object.entries(fields as Record<string, unknown>)) {
        const judged = withoutResolvedOptions(field);
        if (judged === field) continue;
        next ??= { ...(fields as Record<string, unknown>) };
        next[name] = judged;
    }
    return next ? { ...(document as object), fields: next } : document;
}

/**
 * [ADR-0153 D4] A served object document with the platform's own `_sync_`
 * provenance columns left out of its name-keyed `fields`. The injected-columns
 * plan gives them to a `managedBy: 'synced'` object, the read serves the
 * effective schema (#6562), and `ObjectSchema` reserves the `_sync_` prefix
 * against AUTHOR fields, so judged as served every synced object would read
 * `valid: false` over columns the platform added. Only a field identical to
 * the platform's definition is left out: an author's `_sync_` field stays and
 * is refused by name, as it must be. By reference when there is none.
 */
function withoutInjectedSyncProvenanceColumns(document: unknown): unknown {
    if (!document || typeof document !== 'object') return document;
    const fields = (document as { fields?: unknown }).fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return document;
    let next: Record<string, unknown> | undefined;
    for (const name of SYNC_PROVENANCE_COLUMNS) {
        const field = (fields as Record<string, unknown>)[name];
        if (field === undefined || !isInjectedColumnDefinition(field, SYNC_PROVENANCE_FIELD_DEFS[name])) continue;
        next ??= { ...(fields as Record<string, unknown>) };
        delete next[name];
    }
    return next ? { ...(document as object), fields: next } : document;
}

/**
 * Compute spec diagnostics for a single metadata document.
 *
 * Returns `undefined` when the type has no registered Zod schema
 * (`function` / `service` / `router`, or any plugin type that has not
 * called `registerMetadataTypeSchema()`). Callers MUST treat that as
 * "no opinion" — not as "valid" — and either skip decoration entirely
 * or surface a `validatable: false` flag if their UI cares.
 */
export function computeMetadataDiagnostics(
    type: string,
    item: unknown,
): MetadataDiagnostics | undefined {
    const singular = pluralToSingular(type);
    const schema = getMetadataTypeSchema(singular);
    if (!schema) return undefined;

    if (item === null || item === undefined || typeof item !== 'object') {
        return {
            valid: false,
            errors: [{
                path: '',
                message: 'Metadata document must be a non-null object',
                code: 'invalid_type',
            }],
        };
    }

    // [#7656] Strip EVERY read decoration — the shared
    // `METADATA_READ_DECORATIONS` list — before re-validating, not just the
    // `_diagnostics` key this function stamps itself.
    //
    // This is a re-parse of a SERVED document in exactly the sense the module
    // header of `spec/kernel/metadata-read-decorations.ts` means, so it is the
    // third consumer of that list (after the write path's verbatim persist and
    // the cold-boot flow bind) and must read it rather than keep a private
    // one-key copy. The private copy predated `_draft` joining the list, and
    // the schemas being closed since #4001 turned that gap into a verdict about
    // the READER: `?preview=draft` stamps `_draft:true` on the item (both the
    // single-item exit and the list overlay) and then decorates it, so the
    // strict schema rejected our own badge BY NAME and every valid draft came
    // back `valid:false / unrecognized_keys: ["_draft"]`.
    //
    // ⛔ The item schema is NOT the thing to loosen here: `_draft` is not a
    // document key and must stay rejected when it appears in a stored body. It
    // is the response's badge, which is precisely what the decoration list
    // says. Same class as #6810 (`indexed`), different remedy — that key did
    // not belong on the served body at all and left at its injection site,
    // whereas this one is read by the UI and belongs on the response.
    // [#26886] …and judge each picklist-bound field as its author wrote it:
    // the `options` the runtime resolved onto it are not part of that shape
    // ({@link withoutResolvedPicklistOptions}).
    //
    // [#29696] …and judge a FLOW in the spelling every door judges it in: its
    // ADR-0087 D2-converted body ({@link storedFlowVerdictBody}, the seam the
    // save door's fallback verdict, both publish doors and the restore doors
    // judge through). A served flow is a row at rest that no read converts
    // (`convertStoredItem` skips `flow`; the engine converts it when it
    // registers it), so judged as stored a legacy D2 spelling (`get_record`
    // `config.filters`) read `valid: false` while every door and the engine
    // accepted it. For the VERDICT only: the read serves the body it was
    // handed. Not a redaction, so the #8154 order below is untouched: the
    // body judged is still the unredacted one.
    //
    // [ADR-0153 D4] …and judge a served object without the `_sync_` provenance
    // columns the platform injected on a synced object
    // ({@link withoutInjectedSyncProvenanceColumns}): the author may not write
    // them, so the document the author wrote never held them.
    const stripped = storedFlowVerdictBody(singular, stripReadDecorations(item));
    const candidate = withoutResolvedPicklistOptions(
        singular === 'object' ? withoutInjectedSyncProvenanceColumns(stripped) : stripped,
    );

    // [#25783] A document parsed before against this same schema is answered
    // from the memo — see "The verdict memo" above.
    const key = contentKey(candidate);
    if (key === undefined) return parseDiagnostics(schema, candidate);
    let verdicts = VERDICTS_BY_SCHEMA.get(schema);
    if (!verdicts) VERDICTS_BY_SCHEMA.set(schema, (verdicts = new Map()));
    let verdict = verdicts.get(key);
    if (verdict) {
        verdicts.delete(key);
    } else {
        verdict = parseDiagnostics(schema, candidate);
        if (verdicts.size >= VERDICTS_PER_SCHEMA) verdicts.delete(verdicts.keys().next().value as string);
    }
    verdicts.set(key, verdict);
    return copyDiagnostics(verdict);
}

/** The parse {@link computeMetadataDiagnostics} answers with, uncached. */
function parseDiagnostics(schema: z.ZodType, candidate: unknown): MetadataDiagnostics {
    const parsed = (schema as z.ZodTypeAny).safeParse(candidate);
    if (parsed.success) {
        return { valid: true };
    }

    // [#5598] NOT `parsed.error.issues.map(…)`. Zod folds every branch of a
    // failed `z.union` into ONE top-level issue whose path is `''` and whose
    // message is the literal `"Invalid input"`; a plain `.map()` therefore put
    // exactly that on `_diagnostics` and dropped the branch that says WHICH key
    // is wrong. `ViewMetadataSchema` IS a top-level union, so EVERY stored view
    // with a defect degraded to one rootless line and Studio's inline field
    // errors had nothing to highlight — the read-path twin of the save-path
    // defect #5364 fixed, and the fifth consumer of one mechanism (#4971,
    // #5014, #5341, #5364).
    //
    // Reusing `zodIssuesToMetadataIssues` rather than re-deriving the policy is
    // the point: branch selection (drop the branches that only mismatch a root
    // KIND, fewest-issues wins, `unrecognized_keys` breaks the tie, ties all
    // emitted under a cap, nested unions recursed with absolute paths) is
    // defined once, so opening a broken document and saving it give the author
    // the same words — including which union heads stay: a head that is only
    // zod's bare `"Invalid input"` is dropped once an entry below explains it,
    // so `errors[0]` is the first located cause, and a head carrying the
    // schema's own sentence stays ahead of its causes. Read entries by `path`
    // and `code`, never by index.
    const errors = zodIssuesToMetadataIssues(parsed.error.issues);

    return { valid: false, errors };
}

/**
 * Attach `_diagnostics` to a single metadata item, and apply the type's
 * read-path redactor. Returns the item unchanged when neither applies, or
 * when the input is not an object.
 *
 * The returned reference is always a shallow copy when decoration
 * occurs — callers must not assume identity equality with the input.
 *
 * [#8154] ⛔ THE ORDER OF THE TWO STATEMENTS BELOW IS LOAD-BEARING, and it is
 * why redaction is composed HERE rather than applied at each read exit beside
 * `governServedObject` (whose own docblock in `protocol.ts` explains why
 * governance and injection went the other way).
 *
 * Diagnostics MUST be computed on the RAW stored body. Measured, in the
 * predicted direction: computing them on the redacted body flips
 * `valid:false` → `valid:true` for exactly the rows holding a stored cleartext
 * credential — because the redacted body is the one the post-#8078 schema
 * ACCEPTS — which destroys the `#8081` item-3 migration inventory. That badge
 * is the operator's only enumeration of which rows still need migrating, so
 * inverting these two lines silently removes the remedy while the leak it was
 * tracking looks fixed. Composed into one function so no call site can invert
 * an ordering it cannot see.
 *
 * Redaction runs even when diagnostics are `undefined`. A type with a
 * registered redactor and no registered Zod schema is exactly the shape a
 * plugin's secret-bearing type arrives in, and an early `return item` on the
 * diagnostics miss would serve its credentials in cleartext — a fail-open
 * keyed on an unrelated registration.
 */
export function decorateMetadataItem<T>(type: string, item: T): T {
    if (!item || typeof item !== 'object') return item;
    const found = withWebhookCompletenessFindings(type, item, computeMetadataDiagnostics(type, item));
    // [#43588] A draft previewed in a list or by name is tagged `_draft`.
    const diagnostics = (item as { _draft?: unknown })._draft === true ? webhookFindingsAsDraftWarnings(found) : found;
    const served = redactMetadataItem(type, item);
    if (!diagnostics) return served;
    return { ...(served as Record<string, unknown>), _diagnostics: diagnostics } as T;
}

/**
 * Decorate an array of metadata items. Non-array inputs and non-object
 * elements are returned unchanged, preserving the upstream defensive
 * "items may be a wrapped or naked array" contract documented in
 * `rest-server.ts`.
 */
export function decorateMetadataItems<T>(type: string, items: T[]): T[] {
    if (!Array.isArray(items)) return items;
    return items.map((item) => decorateMetadataItem(type, item));
}

// ---------------------------------------------------------------------------
// [#26707] The publish verdict on a draft's `_diagnostics`
// ---------------------------------------------------------------------------

/**
 * A runtime-gate finding's path, re-spelled relative to the item it was found
 * on: the gate spells it inside its private per-write snapshot
 * (`flows[0].edges[1].condition`, `objects.invoice.fields.total`), and
 * `_diagnostics` paths are dotted and item-relative (`edges.1.condition`), the
 * spelling Studio's inline errors and canvas badges resolve. A path that does
 * not start at the written item (a finding located on a sibling, or a `where`-
 * style locator) is kept as the gate wrote it.
 */
function itemRelativeIssuePath(type: string, name: string, path: string): string {
    const stackKey = stackKeyForType(pluralToSingular(type));
    if (!stackKey) return path;
    let rest: string | undefined;
    for (const prefix of [`${stackKey}[0]`, `${stackKey}.${name}`]) {
        if (path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[`)) {
            rest = path.slice(prefix.length);
            break;
        }
    }
    if (rest === undefined) return path;
    return rest.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
}

/**
 * Fold what publishing a draft would refuse into the draft's `_diagnostics`.
 *
 * `issues` are the runtime authoring gate's refusal for the draft body —
 * `ObjectStackProtocolImplementation#draftPublishVerdict`, the judgement the
 * publish door enforces — and each becomes one `errors[]` entry carrying the
 * publish's own `message`, with its `rule` id as the entry's `code`. Any of
 * them makes the verdict `valid: false`: the draft is still stored, but it does
 * not say it is valid while the publish says it is not. No issues: the schema
 * verdict is returned as it was. A type with no schema verdict (`undefined`)
 * gets one only when there is something to report.
 *
 * [#43588] A webhook's `webhook/without-triggers` finding, an error on the
 * published item, is a warning here unless the publish refuses it ([#43823]):
 * it does not when the live webhook it replaces already has no trigger.
 */
export function withPublishVerdict(
    type: string,
    name: string,
    itemDiagnostics: MetadataDiagnostics | undefined,
    issues: readonly RuntimeAuthoringIssue[],
): MetadataDiagnostics | undefined {
    const diagnostics = webhookFindingsAsDraftWarnings(itemDiagnostics);
    if (issues.length === 0) return diagnostics;
    const refusals = issues.map((issue) => ({
        path: itemRelativeIssuePath(type, name, issue.path),
        message: issue.message,
        code: issue.rule,
    }));
    // [#31866] A read warning the publish now refuses (same path, same words:
    // the read's `list-view-field-unknown` pass and the gate run one rule) is
    // reported once, as the refusal.
    const findingKey = (entry: { path: string; message: string }) => JSON.stringify([entry.path, entry.message]);
    const refused = new Set(refusals.map(findingKey));
    const verdict: MetadataDiagnostics = {
        ...diagnostics,
        valid: false,
        errors: [...(diagnostics?.errors ?? []), ...refusals],
    };
    const kept = diagnostics?.warnings?.filter((warning) => !refused.has(findingKey(warning)));
    if (!kept || kept.length === diagnostics?.warnings?.length) return verdict;
    if (kept.length > 0) return { ...verdict, warnings: kept };
    delete verdict.warnings;
    return verdict;
}

/**
 * [#34818] The draft types whose served `_diagnostics.warnings` carry the gate's
 * advisories ({@link withPublishAdvisories}). A type joins when its editor has a
 * place that shows them on the element they name: the flow designer's Problems
 * tab, its per-node badges and the publish drawer. Every other type's draft is
 * served as before, its advisories still returned on the publish's 2xx.
 */
const DRAFT_ADVISORY_TYPES: ReadonlySet<string> = new Set(['flow']);

/**
 * Fold what publishing a draft would still SAY into the draft's `_diagnostics`:
 * the runtime gate's advisories for the draft body (the findings a publish that
 * passes returns on its 2xx), each as one `warnings[]` entry. The entry's
 * `message` is the finding's user sentence (`userMessage`, composed in the
 * read's `userTextLocales`) when the finding has one, else its developer
 * `message`; its `path` is item-relative as for {@link withPublishVerdict}.
 * Warnings never change `valid`. An advisory whose path and words a warning
 * already carries is not repeated. Only for {@link DRAFT_ADVISORY_TYPES}; any
 * other type, and no advisories, return `diagnostics` itself.
 */
export function withPublishAdvisories(
    type: string,
    name: string,
    diagnostics: MetadataDiagnostics | undefined,
    advisories: readonly RuntimeAuthoringIssue[],
): MetadataDiagnostics | undefined {
    if (advisories.length === 0 || !DRAFT_ADVISORY_TYPES.has(pluralToSingular(type))) return diagnostics;
    const findingKey = (entry: { path: string; message: string }) => JSON.stringify([entry.path, entry.message]);
    const prior = diagnostics?.warnings ?? [];
    const seen = new Set(prior.map(findingKey));
    const added: Array<{ path: string; message: string }> = [];
    for (const advisory of advisories) {
        const entry = {
            path: itemRelativeIssuePath(type, name, advisory.path),
            message: typeof advisory.userMessage === 'string' && advisory.userMessage.trim() !== ''
                ? advisory.userMessage
                : advisory.message,
        };
        const key = findingKey(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        added.push(entry);
    }
    if (added.length === 0) return diagnostics;
    return { ...diagnostics, valid: diagnostics?.valid ?? true, warnings: [...prior, ...added] };
}

// ---------------------------------------------------------------------------
// [#29196] The lint's `form-field-unknown` on a served form's `_diagnostics`
// [#29309] …and its sibling `form-section-group-unknown`
// ---------------------------------------------------------------------------
//
// A form section naming a field its object does not have is Zod-valid, so the
// schema verdict above reads `valid: true`, and the renderer skips the field.
// `validateFormLayout` (`@objectstack/lint`) is the rule that says so, and it
// ran only in the CLI. The read now runs that rule on the body it serves
// and puts each `form-field-unknown` finding in `_diagnostics.warnings`, with
// the rule's own message: one spelling, no second rule. [#29309] The rule's
// other finding, `form-section-group-unknown` (a section's `group` names a
// field group the object does not declare, so the whole section renders
// nothing), is the same silent skip and travels the same way. The objects the
// lookup answers carry their `fieldGroups`, which is all that finding reads.
//
// [ADR-0159 D9] A form is a `form` item from protocol 19, so the `form` read is
// the one that carries both findings: the served item is handed to the rule as
// the stack's `forms[]` entry, the shape the save and publish gate judges. A
// `view` read still runs the rule on the body it serves, where the only form
// the rule reads is a bare form view (root `sections`); a view container holds
// lists only and the rule reads no form out of one.
//
// Save and publish answer both findings as `advisories` on their own: the
// rule is crossed to the runtime gate (`runtimeTypes: ['form']` in
// `@objectstack/lint`'s `AUTHORING_RULES`). That is not a second report on
// this read: the read carries no runtime advisory, only the publish verdict's
// refusals (`withPublishVerdict`), and these findings are never refusals.
//
// A WARNING, never an error: the spec's `MetadataValidationResult` calls
// warnings non-blocking, `valid` stays the schema's answer, and neither a save
// nor a publish reads it. The entry is the spec's `{ path, message }`, the
// shape the read's other derived warnings already take (the admin read's
// anonymous-intake reasons, a view container's rename note).
//
// The field set is the one the door already resolves for the item: the
// caller's object lookup (`registry.getObject` at the read, the served object
// with its extensions folded on), asked for the object names the body itself
// spells. A name it cannot resolve is left out of the universe, and the rule
// then judges nothing for that form: no false warning.
//
// Loaded lazily from the package root, as `build-probes.ts` loads its lint
// rule: the kernel boot path reaches `@objectstack/lint` only through its
// `/runtime` entry, and a form or view read is where this one is first needed.

/** The names this pass reads from `@objectstack/lint`. */
interface FormLayoutLint {
    validateFormLayout: (stack: Record<string, unknown>) => ReadonlyArray<{ rule: string; path: string; message: string }>;
    /** The rule ids served on the read: `form-field-unknown`, `form-section-group-unknown`. */
    servedRules: ReadonlySet<string>;
}

let formLayoutLint: Promise<FormLayoutLint | undefined> | undefined;

function loadFormLayoutLint(): Promise<FormLayoutLint | undefined> {
    formLayoutLint ??= import('@objectstack/lint').then(
        (lint) => ({
            validateFormLayout: lint.validateFormLayout,
            servedRules: new Set([lint.FORM_FIELD_UNKNOWN, lint.FORM_SECTION_GROUP_UNKNOWN]),
        }),
        () => undefined,
    );
    return formLayoutLint;
}

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Every object name the body spells (`object` / `objectName`), at any depth. */
function spelledObjectNames(value: unknown, into: Set<string>, depth = 0): Set<string> {
    if (depth > 16) return into;
    if (Array.isArray(value)) {
        for (const entry of value) spelledObjectNames(entry, into, depth + 1);
    } else if (isRec(value)) {
        for (const [key, inner] of Object.entries(value)) {
            if ((key === 'object' || key === 'objectName') && typeof inner === 'string' && inner) into.add(inner);
            else spelledObjectNames(inner, into, depth + 1);
        }
    }
    return into;
}

/**
 * Add the lint's `form-field-unknown` and `form-section-group-unknown`
 * warnings to a served form's (or view's) `_diagnostics`. Returns `served`
 * itself when there is nothing to add.
 *
 * `getObject` is the door's own object lookup; an object it does not answer
 * is not judged.
 */
export async function withFormLayoutWarnings<T>(
    type: string,
    served: T,
    getObject: ((name: string) => unknown) | undefined,
): Promise<T> {
    const singular = pluralToSingular(type);
    if ((singular !== 'form' && singular !== 'view') || !isRec(served) || !getObject) return served;
    const lint = await loadFormLayoutLint();
    if (!lint) return served;
    // [#29309] The served body is the rule's input as it is, under the stack
    // key of its own type (`forms` for a form item, `views` for a view): the
    // same walk the save and publish gate runs, so the read needs no adapter
    // of its own.
    const stackKey = singular === 'form' ? 'forms' : 'views';
    const objects: Rec[] = [];
    for (const name of spelledObjectNames(served, new Set())) {
        const object = getObject(name);
        if (isRec(object)) objects.push({ ...object, name });
    }
    if (objects.length === 0) return served;
    const name = typeof served.name === 'string' ? served.name : '';
    const warnings = lint.validateFormLayout({ objects, [stackKey]: [served] })
        .filter((finding) => lint.servedRules.has(finding.rule))
        .map((finding) => ({
            path: itemRelativeIssuePath(singular, name, finding.path),
            message: finding.message,
        }));
    if (warnings.length === 0) return served;
    const prior = served._diagnostics as MetadataDiagnostics | undefined;
    const diagnostics: MetadataDiagnostics = {
        ...(prior ?? { valid: true }),
        warnings: [...(prior?.warnings ?? []), ...warnings],
    };
    return { ...served, _diagnostics: diagnostics } as T;
}

// ---------------------------------------------------------------------------
// [#31866] The lint's `list-view-field-unknown` on a served view's
// `_diagnostics`: the list-view counterpart of the form pass above
// ---------------------------------------------------------------------------
//
// A list view column naming a field its object lacks is Zod-valid, so a view
// that never passed a write door (a plugin's code-registered view, a stored
// row whose object later lost the field) read `valid: true` with nothing
// else. The list then opened on a refused query (`400 INVALID_FIELD` on the
// projection) and nothing named the column. `validateListViewFieldRefs`
// (`@objectstack/lint`) is the rule that says so; this pass runs it on the
// body the read serves and puts each `list-view-field-unknown` finding in
// `_diagnostics.warnings`, in the rule's own words: one spelling, no second
// rule. Every list-view shape the rule walks is judged: a list `ViewItem`
// (`config`), the flattened list overlay, a container's `list` and its
// `listViews`.
//
// A WARNING on the read, as the form pass: `valid` stays the schema's answer,
// and the entry is the spec's `{ path, message }` (no `code`). The write
// doors are unchanged: an active save and a publish already run the same
// rule through the reference-integrity suite and refuse the finding (`error`
// tier there), and the draft read already carries that refusal as an error
// (`withPublishVerdict`). So a finding is added here only where no error
// already sits at its path, and a publish refusal drops the warning it
// repeats (see `withPublishVerdict`): one finding, one entry.
//
// The universe is the one the form pass uses (the door's own `getObject`, for
// the object names the body spells); handed no options, the rule skips a list
// view whose object it cannot resolve, so an unresolved binding gets no false
// warning.

/** The names this pass reads from `@objectstack/lint`. */
interface ListViewFieldLint {
    validateListViewFieldRefs: (stack: Record<string, unknown>) => ReadonlyArray<{ rule: string; path: string; message: string }>;
    /** The rule id served on the read: `list-view-field-unknown`. */
    servedRule: string;
}

let listViewFieldLint: Promise<ListViewFieldLint | undefined> | undefined;

function loadListViewFieldLint(): Promise<ListViewFieldLint | undefined> {
    listViewFieldLint ??= import('@objectstack/lint').then(
        (lint) => ({
            validateListViewFieldRefs: lint.validateListViewFieldRefs,
            servedRule: lint.LIST_VIEW_FIELD_UNKNOWN,
        }),
        () => undefined,
    );
    return listViewFieldLint;
}

/**
 * Add the lint's `list-view-field-unknown` warnings to a served view's
 * `_diagnostics`. Returns `served` itself when there is nothing to add.
 *
 * `getObject` is the door's own object lookup; an object it does not answer
 * is not judged. A finding at a path the served `_diagnostics` already
 * reports as an error is not repeated.
 */
export async function withListViewFieldWarnings<T>(
    type: string,
    served: T,
    getObject: ((name: string) => unknown) | undefined,
): Promise<T> {
    if (pluralToSingular(type) !== 'view' || !isRec(served) || !getObject) return served;
    const lint = await loadListViewFieldLint();
    if (!lint) return served;
    const objects: Rec[] = [];
    for (const name of spelledObjectNames(served, new Set())) {
        const object = getObject(name);
        if (isRec(object)) objects.push({ ...object, name });
    }
    if (objects.length === 0) return served;
    const prior = served._diagnostics as MetadataDiagnostics | undefined;
    const reported = new Set((prior?.errors ?? []).map((error) => error.path));
    const name = typeof served.name === 'string' ? served.name : '';
    const warnings = lint.validateListViewFieldRefs({ objects, views: [served] })
        .filter((finding) => finding.rule === lint.servedRule)
        .map((finding) => ({
            path: itemRelativeIssuePath('view', name, finding.path),
            message: finding.message,
        }))
        .filter((warning) => !reported.has(warning.path));
    if (warnings.length === 0) return served;
    const diagnostics: MetadataDiagnostics = {
        ...(prior ?? { valid: true }),
        warnings: [...(prior?.warnings ?? []), ...warnings],
    };
    return { ...served, _diagnostics: diagnostics } as T;
}

// ---------------------------------------------------------------------------
// [#34901, #42179, #44030] The universe the field names of a view, a form, a
// dataset, a report, a dashboard and a page are judged against while a package
// that extends their object is disabled
// ---------------------------------------------------------------------------

/**
 * [#34901, #42179, #44030] The objects a `view`, `form`, `dataset`, `report`,
 * `dashboard` or `page` write is judged against: each object a disabled package extends,
 * with the fields that package alone adds folded IN
 * (`includeDisabledExtensions`, the fold the storage layer keeps), and every
 * other object exactly as served.
 *
 * A disable withholds the fields its extensions add from the served object,
 * while the items that read them keep naming them on purpose: re-enabling the
 * package serves the field again with no write. Judged against the served
 * objects, every save of such an item (a rename, a pin, a Studio edit) was
 * refused for as long as the package stayed off. Judged against this fold, a
 * withheld name is the real, stored field it is, wherever the item names it:
 * a view's column, sort, filter, grouping level or searchable field, a form's
 * section, a dataset's dimension or measure, a report's or a dashboard's
 * filter, a page block's column or filter. A name no contributor declares is
 * still unknown.
 *
 * [#42179] Of the fields, only the withheld names come from the storage fold
 * (what else it carries, a `.custom` pair's field groups say, stays). A field the
 * object still serves keeps its SERVED definition: a disabled package may also
 * redeclare a field another contributor declares, and its definition is
 * neither what the object serves nor what the query runs on while it is off.
 * Taken from the storage fold, a `sum` over the owner's number was refused as
 * one over the disabled package's text. The gate asks the storage fold's own
 * reading second, of a body this one refuses
 * ({@link withDisabledRedeclarationsFolded}), so a body right only with the
 * package on keeps saving too.
 *
 * The runtime authoring gate applies it to the merged universe (registered
 * and stored halves alike), so a stored overlay of an extended object is
 * folded the same way. ⛔ For the types `JUDGED_AGAINST_STORAGE_FOLD`
 * (`protocol-authoring-gate.ts`) names, and no other: that set is the
 * authority, and its call site gives the reason for each. A flow, a formula or
 * a validation rule written while the package is off stays out, because it
 * would read or write a value the served object does not carry. A served view's
 * and a served form's lint reads the same fold ({@link viewLintObjectLookup}),
 * so the read and the save door judge one body alike.
 */
export function withDisabledExtensionsFolded(registry: unknown, objects: unknown[]): unknown[] {
    return foldDisabledExtensions(registry, objects, withServedFieldDefinitions);
}

/**
 * [#42179] The second reading of the same objects: the plain storage fold,
 * where a field a disabled package redeclares carries THAT package's
 * definition, as it will be served once the package is enabled again.
 * `undefined` when no disabled package redeclares a field of any of them: the
 * two readings are then one, and there is nothing further to ask. A field left
 * alone is the same object in both, so the comparison is by reference.
 *
 * The save gate asks it only of a body the served definitions refuse
 * ({@link withDisabledExtensionsFolded}). An item saved while the package was
 * on is right by this reading alone, and renaming it while the package is off
 * must not be refused.
 */
export function withDisabledRedeclarationsFolded(registry: unknown, objects: unknown[]): unknown[] | undefined {
    let redeclares = false;
    const folded = foldDisabledExtensions(registry, objects, (storage, served) => {
        const { fields } = storage;
        const servedFields = served.fields;
        if (isRec(fields) && isRec(servedFields)) {
            redeclares ||= Object.keys(servedFields).some((name) => fields[name] !== servedFields[name]);
        }
        return storage;
    });
    return redeclares ? folded : undefined;
}

/**
 * The fold both readings above share: each object a disabled package withholds
 * a field of, as `read` answers it from the storage fold and the served
 * object, and every other object by reference.
 */
function foldDisabledExtensions(registry: unknown, objects: unknown[], read: (storage: Rec, served: Rec) => Rec): unknown[] {
    const r = registry as {
        getWithheldExtensionFields?: (name: string) => Record<string, unknown>;
        foldObjectExtendersOnto?: (name: string, base: unknown, options?: { includeDisabledExtensions?: true }) => unknown;
    } | null | undefined;
    if (typeof r?.getWithheldExtensionFields !== 'function' || typeof r.foldObjectExtendersOnto !== 'function') return objects;
    let changed = false;
    const folded = objects.map((object) => {
        const name = (object as { name?: unknown } | null)?.name;
        if (typeof name !== 'string' || Object.keys(r.getWithheldExtensionFields!(name)).length === 0) return object;
        try {
            const storage = r.foldObjectExtendersOnto!(name, object, { includeDisabledExtensions: true });
            if (storage === object || storage === null || typeof storage !== 'object') return object;
            changed = true;
            const packageId = (object as { _packageId?: unknown })._packageId;
            const judged = read(storage as Rec, object as Rec);
            return packageId === undefined ? judged : { ...judged, _packageId: packageId };
        } catch {
            // The fold is a read over in-memory contributors; a failure leaves
            // the served object, the judgement this write had before.
            return object;
        }
    });
    return changed ? folded : objects;
}

/**
 * [#42179] `storage` with every field `served` carries in `served`'s own
 * definition, so only the names a disable withholds are the storage fold's.
 * Both are read in the name-keyed spelling the registry's fold merges; any
 * other `fields` is left as the fold answered it.
 */
function withServedFieldDefinitions(storage: Rec, served: Rec): Rec {
    if (!isRec(storage.fields) || !isRec(served.fields)) return storage;
    return { ...storage, fields: { ...storage.fields, ...served.fields } };
}

/**
 * [#34901] The object lookup a served view's lint passes judge a name against
 * ({@link withViewLintWarnings}): the object `registry` serves, with the
 * fields only disabled packages add folded in exactly as the save door folds
 * them ({@link withDisabledExtensionsFolded}).
 *
 * Judged against the served object, a view naming a field a disabled package
 * adds read back `list-view-field-unknown` (and `form-field-unknown`) on a
 * body the save door accepts, and a consumer that followed the warning would
 * delete the column re-enabling the package is meant to bring back. A name no
 * contributor declares still warns. An object the registry does not answer is
 * not judged, as before.
 */
export function viewLintObjectLookup(registry: unknown): (name: string) => unknown {
    const r = registry as { getObject?: (name: string) => unknown } | null | undefined;
    return (name) => {
        const served = r?.getObject?.(name);
        if (served === null || typeof served !== 'object') return served;
        return withDisabledExtensionsFolded(registry, [served])[0];
    };
}

/**
 * The two lint passes a served read runs, in order: the form layout
 * ({@link withFormLayoutWarnings}: a `form` item, or a bare form view) and
 * the list-view field references ({@link withListViewFieldWarnings}: a `view`
 * only).
 */
export async function withViewLintWarnings<T>(
    type: string,
    served: T,
    getObject: ((name: string) => unknown) | undefined,
): Promise<T> {
    return withListViewFieldWarnings(type, await withFormLayoutWarnings(type, served, getObject), getObject);
}

// ---------------------------------------------------------------------------
// ADR-0047 — reference-integrity diagnostics for list views
// ---------------------------------------------------------------------------

/** Minimal object-definition shape the reference checker needs. */
interface ObjectDefLike {
    fields?: Record<string, { type?: string }> | Array<{ name: string; type?: string }>;
}

function fieldMap(objectDef: ObjectDefLike): Map<string, { type?: string }> {
    const map = new Map<string, { type?: string }>();
    const fields = objectDef?.fields;
    if (Array.isArray(fields)) {
        for (const f of fields) if (f?.name) map.set(f.name, f);
    } else if (fields && typeof fields === 'object') {
        for (const [name, f] of Object.entries(fields)) map.set(name, f ?? {});
    }
    return map;
}

/**
 * Cross-document reference checks Zod cannot express: every field a list
 * view's user-facing filter surface points at must exist on the source
 * object, and binding-dependent visualizations must have resolvable
 * bindings (kanban → select-like `groupByField`).
 *
 * Pure function — callers (read decoration, the ADR-0033 AI apply loop)
 * supply the already-resolved object definition. Returns `{ valid: true }`
 * when every reference resolves; errors use the same wire shape as
 * {@link computeMetadataDiagnostics} so consumers can merge the two.
 *
 * Spec-shape validation stays in `computeMetadataDiagnostics`; this only
 * covers what a schema alone cannot see.
 */
export function computeViewReferenceDiagnostics(
    view: Record<string, unknown>,
    objectDef: ObjectDefLike,
): MetadataDiagnostics {
    const fields = fieldMap(objectDef);
    const errors: NonNullable<MetadataDiagnostics['errors']> = [];
    const requireField = (name: unknown, path: string) => {
        if (typeof name !== 'string' || !name) return;
        if (!fields.has(name)) {
            errors.push({
                path,
                message: `Field "${name}" does not exist on the source object`,
                code: 'reference_not_found',
            });
        }
    };

    const userFilters = view?.userFilters as
        | { fields?: Array<{ field?: string }>; tabs?: Array<{ filter?: Array<{ field?: string; value?: unknown }> }> }
        | undefined;
    // [#45477] A rule names its own field, and may name a second one its value
    // compares with (`{ $field: 'other' }`).
    const requireRuleFields = (rule: { field?: string; value?: unknown } | undefined, path: string) => {
        requireField(rule?.field, `${path}.field`);
        if (isViewFilterFieldReference(rule?.value)) requireField(rule.value.$field, `${path}.value.$field`);
    };
    userFilters?.fields?.forEach((f, i) => requireField(f?.field, `userFilters.fields.${i}.field`));
    userFilters?.tabs?.forEach((t, i) =>
        t?.filter?.forEach((r, j) => {
            // [#28020] An any-of group element names no field itself; each of
            // its rules names one, and each is checked like a top-level rule.
            if (isViewFilterOrGroup(r)) {
                const rules = Array.isArray(r.or) ? (r.or as Array<{ field?: string; value?: unknown }>) : [];
                rules.forEach((rule, k) => requireRuleFields(rule, `userFilters.tabs.${i}.filter.${j}.or.${k}`));
                return;
            }
            requireRuleFields(r, `userFilters.tabs.${i}.filter.${j}`);
        }));

    // A list view's OWN `tabs` and `filterableFields` are not walked: each is a
    // `retiredKey` tombstone on every list-view shape. The write door refuses
    // it, and a stored or artifact-shipped body has it stripped by the
    // conversion replay before it is served. A body that still carries it is
    // already badged by the spec diagnostics, with the tombstone's prescription.

    const kanban = view?.kanban as { groupByField?: string } | undefined;
    if (kanban?.groupByField) {
        requireField(kanban.groupByField, 'kanban.groupByField');
        const def = fields.get(kanban.groupByField);
        if (def && def.type && !['select', 'multi-select', 'boolean', 'lookup', 'master_detail', 'user'].includes(def.type)) {
            errors.push({
                path: 'kanban.groupByField',
                message: `Field "${kanban.groupByField}" (type "${def.type}") cannot group a kanban — use a select-like field`,
                code: 'invalid_binding',
            });
        }
    }

    return errors.length ? { valid: false, errors } : { valid: true };
}
