// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#25467 E0] Part of the module preamble of `protocol.ts`, moved here verbatim: the metadata
// write face and what a write is judged by: the spec validation findings, the shallow diff,
// destructive object change detection and its remedy.
//
// A MOVE, not a redesign: every declaration below is byte-identical to the text that stood
// above `ObjectStackProtocolImplementation`; only the imports and the export list at the foot
// are new. `protocol.ts` re-exports what it exported.
import {
    isVirtualSearchField,
    type SearchFieldMeta,
} from '@objectstack/spec/data';
import { isFederatedObject } from '@objectstack/core';
import type { MetadataIssueEntry } from './protocol-metadata-issues.js';
import { metadataIssueHeadline } from './protocol-client-failures.js';
import { declaredRenamesOf } from './protocol-destructive-renames.js';

/**
 * [commit d806081dd] The `422 INVALID_METADATA` findings clause, rendered PER FACE.
 *
 * The refusal is raised in one place ({@link
 * ObjectStackProtocolImplementation.saveMetaItem}'s overlay spec check) and
 * quoted onto whatever response the caller's catch builds, so one clause is
 * read on every face at once — and the faces do not agree on whether the
 * structured `issues[]` array reaches the consumer beside it. Where it does,
 * restating the prose here is the #10524 duplication exactly: every console
 * rendering both channels shows each finding twice. Where it does NOT, this
 * clause is the SOLE carrier and trimming it deletes the author's
 * prescription from the wire outright.
 *
 * ## The polarity is the load-bearing decision, not the wording
 *
 * Silence renders the FULL prose — byte-identical to what every face carried
 * before this card. Only a face that positively declares it carries the
 * structured channel gets the headline. That direction is deliberate and is
 * the opposite of a convenience default:
 *
 *  - the destructive direction (deleting prose) requires an explicit,
 *    reviewable declaration at a call site, so it can never happen by
 *    omission;
 *  - a new write door added later, or one whose author never read this
 *    comment, keeps the complete sentence. The failure mode of forgetting is
 *    a redundant sentence on a console, not an author who is told a body is
 *    invalid and never told which key.
 *
 * ⛔ Do not invert this to "trim by default, message-only faces opt out".
 * Measured on `origin/main` for THIS gate (see
 * `protocol.invalid-metadata-422-face-inventory.test.ts`): four of the seven
 * callers are message-only, and two of them live in OTHER packages
 * (`@objectstack/runtime`'s ADR-0045 visibility flip, `plugin-security`'s
 * permission-set projection) where no face can be stated without making the
 * field caller-settable. Under the inverted polarity those two lose their
 * prescription silently — and `plugin-security`'s remedy sentence
 * ("make the record body spec-valid (the error names the offending key)")
 * is written on the assumption that this clause names it.
 *
 * ⚠️ Unlike the 409's {@link destructiveChangeRemedy}, whose faces differ on
 * WHAT REMEDY EXISTS, the faces here differ only on WHETHER A SECOND CHANNEL
 * CARRIES THE SAME FACTS. Nothing is withheld from anyone: `err.issues` is
 * attached identically on every face, and the headline still names how many
 * findings there are and where they are.
 */
export function specValidationFindings(
    face: MetadataWriteFace | undefined,
    issues: MetadataIssueEntry[],
): string {
    switch (face) {
        case 'meta-envelope':
        case 'meta-dispatch':
            // The door answers with an ADR-0112 error envelope that carries
            // `issues[]` beside the message (`@objectstack/rest`'s
            // `sendError` threads a top-level `issues`; `@objectstack/runtime`'s
            // dispatcher threads `details.issues`). The prose lives there,
            // once. Same headline grammar the seed refusal and the author-time
            // gate compose — count plus `path [zod code]` locators.
            //
            // ⚠️ [#11095] TWO faces, one case, on purpose. The dispatcher split
            // off `'meta-envelope'` because the 409 needed a different REMEDY
            // there — nothing about the 422 moved, and this door's structured
            // channel (`details.issues`) is the very one the comment above
            // names. Letting `'meta-dispatch'` fall to the default instead would
            // have re-introduced the duplication commit d806081dd removed on one door only, with
            // every 409 test green: the polarity below is "declare to trim", so
            // a face that stops declaring loses the trim SILENTLY. Pinned in
            // `protocol.destructive-409-face-inventory.test.ts`'s [#11095]
            // section, which asserts the 422 clause did not move under it.
            return metadataIssueHeadline(issues);
        default:
            // Byte-identical to the clause before commit d806081dd: the first three findings
            // as `<path>: <message>`, then a `(+N more)` tail. Read by
            // `duplicatePackage`'s `failed[].error`, `migrateStoredMetadata`'s
            // `rows[].reason`, `importUnmanagedPackage`'s rolled-back refusal
            // (`'package-unmanaged-import'`, whose one door relays no
            // `issues[]` — see `MetadataWriteFace`), and the two
            // out-of-package log faces — none of which carry `issues[]` to
            // their caller.
            return issues.slice(0, 3)
                .map((i: { path: string; message: string }) => `${i.path || '<root>'}: ${i.message}`)
                .join('; ')
                + (issues.length > 3 ? ` (+${issues.length - 3} more)` : '');
    }
}

/**
 * Phase 3a-destructive: detect changes between an existing object schema
 * and an incoming overlay that would break runtime data — removed fields,
 * field type narrowing, required toggled on without a default, a stored
 * amount switched to `currencyMode: 'record'` (rows left codeless). Returned
 * issues are surfaced as HTTP 409 `destructive_change` unless the caller
 * sets `force: true`, letting the admin UI render a warning dialog before
 * proceeding.
 *
 * A `unique` rule the stored rows already break is judged beside this diff, by
 * {@link uniqueOverDuplicatesFindings}: it reads the rows, and `force` does not
 * lift it.
 *
 * Scope is intentionally narrow for MVP: covers the most common
 * data-loss footguns for `object` and `field` types. Subsequent passes
 * can layer in relationship changes, enum-value removals, etc.
 */
/**
 * Shallow JSON diff used by `diffMetaItem`. Compares the top-level
 * keys of `from` vs `to`; primitive value changes are reported as
 * `changed`, nested objects/arrays that differ structurally are also
 * reported as a single `changed` entry (deep structural diffs are out
 * of scope — Studio renders the full bodies for a side-by-side view).
 */
function diffShallow(
    from: Record<string, unknown>,
    to: Record<string, unknown>,
): {
    added: Array<{ path: string; value: unknown }>;
    removed: Array<{ path: string; value: unknown }>;
    changed: Array<{ path: string; from: unknown; to: unknown }>;
} {
    const added: Array<{ path: string; value: unknown }> = [];
    const removed: Array<{ path: string; value: unknown }> = [];
    const changed: Array<{ path: string; from: unknown; to: unknown }> = [];
    const fromKeys = new Set(Object.keys(from ?? {}));
    const toKeys = new Set(Object.keys(to ?? {}));
    for (const k of toKeys) {
        if (!fromKeys.has(k)) {
            added.push({ path: k, value: (to as any)[k] });
        } else {
            const a = (from as any)[k];
            const b = (to as any)[k];
            const aStr = JSON.stringify(a);
            const bStr = JSON.stringify(b);
            if (aStr !== bStr) {
                changed.push({ path: k, from: a, to: b });
            }
        }
    }
    for (const k of fromKeys) {
        if (!toKeys.has(k)) {
            removed.push({ path: k, value: (from as any)[k] });
        }
    }
    return { added, removed, changed };
}

function detectDestructiveObjectChanges(prev: any, next: any): Array<{
    code: string;
    field?: string;
    message: string;
}> {
    if (!prev || typeof prev !== 'object' || !next || typeof next !== 'object') return [];
    const prevFields = (prev.fields && typeof prev.fields === 'object') ? prev.fields as Record<string, any> : {};
    const nextFields = (next.fields && typeof next.fields === 'object') ? next.fields as Record<string, any> : {};

    const issues: Array<{ code: string; field?: string; message: string }> = [];

    // [#24411] Every finding below names STORED data a save makes unreachable,
    // so a field with no stored column (a `formula`, computed on read —
    // ADR-0079 addendum, item 9) loses nothing when it is removed or retyped.
    // "Stored" is the spec's storage predicate — the one the sortability
    // projection reads — judged from the field's own declaration, ⛔ never a
    // type list kept here. A false finding trains callers to send `force=true`
    // by reflex, which silences the true one on a stored field.
    const isStored = (field: SearchFieldMeta | undefined): boolean => !isVirtualSearchField(field);

    // Removed fields — silently dropping a column is a data-loss event.
    for (const fname of Object.keys(prevFields)) {
        // Skip system fields — those are managed by applySystemFields and
        // re-injected on every registerObject call; they will look "removed"
        // in any user-supplied overlay.
        if (prevFields[fname]?.system) continue;
        if (!isStored(prevFields[fname])) continue;
        if (!(fname in nextFields)) {
            issues.push({
                code: 'field_removed',
                field: fname,
                message: `Field '${fname}' removed — existing data in this column will become inaccessible.`,
            });
        }
    }

    const objectName = typeof next.name === 'string' && next.name ? next.name : prev.name;
    const prevUnitCodeFields = unitCodeFieldsOf(prevFields);
    const declaredUnitCodeFields = newlyDeclaredUnitCodeFieldsOf(prevFields, nextFields, prevUnitCodeFields, isStored);

    // Field type changes — narrowing or incompatible conversions.
    const TYPE_COMPATIBILITY: Record<string, Set<string>> = {
        text: new Set(['textarea', 'markdown', 'html', 'code']),
        number: new Set([]),
        boolean: new Set([]),
        date: new Set(['datetime']),
        datetime: new Set(['date']),
    };
    for (const fname of Object.keys(nextFields)) {
        const prevField = prevFields[fname];
        const nextField = nextFields[fname];
        if (!prevField) continue; // brand-new field — non-destructive
        const prevType = prevField.type;
        const nextType = nextField.type;
        // Judged by what the STORED side loses: an unstored previous field held
        // no values, so retyping it into anything starts from an empty column.
        if (prevType && nextType && prevType !== nextType && isStored(prevField)) {
            const compatible = TYPE_COMPATIBILITY[prevType]?.has(nextType);
            if (!compatible) {
                issues.push({
                    code: 'field_type_change',
                    field: fname,
                    message: `Field '${fname}' type changed from '${prevType}' to '${nextType}' — existing values may not convert cleanly.`,
                });
            }
        }
        // required toggled on without a default — new inserts will start
        // to fail validation, and any null rows already in the table will
        // fail on next save.
        if (!prevField.required && nextField.required && nextField.defaultValue === undefined) {
            issues.push({
                code: 'field_required_no_default',
                field: fname,
                message: `Field '${fname}' is now required but has no default value — existing rows with null values may fail validation.`,
            });
        }
        // [ADR-0144, ruling 6492000994] An existing amount switched to
        // `currencyMode: 'record'` — the sibling of `field_required_no_default`:
        // a one-word config edit that leaves every stored row owing a value.
        // The rows already stored hold an amount and no code; the switch is
        // allowed (the write guard refuses such a row only when a write
        // touches the pair), so this finding acknowledges it and names the
        // explicit backfill. Like its siblings it reads no row: whether the
        // table holds any is not this gate's to judge, and a finding over an
        // empty table costs one `force`. Judged by what the STORED side holds,
        // so a previously unstored field (a formula) raises nothing.
        if (
            nextField?.type === 'currency'
            && nextField.currencyConfig?.currencyMode === 'record'
            && prevField.currencyConfig?.currencyMode !== 'record'
            && isStored(prevField)
        ) {
            const codeField = typeof nextField.currencyConfig.currencyField === 'string'
                ? `'${nextField.currencyConfig.currencyField}'`
                : 'its currency code field';
            issues.push({
                code: 'currency_mode_to_record',
                field: fname,
                message: `Field '${fname}' switched to currencyMode 'record' — rows already stored with an amount and a blank ${codeField} `
                    + 'display as a plain number, fall into the null group of a grouped aggregate, and sit outside every '
                    + 'currency-paired filter until they hold a code; once saved, write it with '
                    + recordCurrencyCodeBackfillRemedy(objectName, fname),
            });
        }
        // [ADR-0144 D2, D5] A stored `record`-mode amount whose `currencyField`
        // is re-pointed at another field — the sibling of
        // `currency_mode_to_record`, raised on the same face, lifted by the same
        // `force`, and reading no row either. The amount is a bare number whose
        // currency is whatever its code field says (ADR-0104 D1), so the save
        // converts nothing: every stored row keeps its number and is read in
        // the currency the NEW pointer holds. Each form the spec admits is a
        // re-point — a sibling field, or a `MASTER_DETAIL.CODE` path a child
        // follows its parent's currency through — in all four directions.
        // Pointers compare as written, as `recordCurrencyFieldOf` reads them:
        // an identical pointer raises nothing, and one differing only in white
        // space names another field. Judged by the STORED side, so a field that
        // was a formula raises nothing. The remedies named are the ones that
        // exist: the code backfill writes a sibling column only (a path's code
        // lives on the parent), and the home-amount recompute is a shell command
        // with no REST door.
        const prevPointer = recordCurrencyPointerOf(prevField);
        const nextPointer = recordCurrencyPointerOf(nextField);
        if (
            prevPointer !== undefined
            && nextPointer !== undefined
            && prevPointer !== nextPointer
            && isStored(prevField)
        ) {
            const nextParent = recordCurrencyPathParentOf(nextPointer);
            const target = nextParent === undefined
                ? `the code '${nextPointer}' holds`
                : `its parent's code, '${nextPointer}' (the record '${nextParent}' references)`;
            let message = `Field '${fname}' re-pointed its currencyField from '${prevPointer}' to '${nextPointer}' — every row `
                + `already stored keeps its amount, and is now read in ${target} instead of the one '${prevPointer}' gave it. `
                + 'No stored amount is converted: a row whose two codes differ now displays, filters and groups under a '
                + 'currency it was not entered in.';
            message += nextParent === undefined
                ? ` A row whose '${nextPointer}' is blank displays as a plain number, falls into the null group of a grouped `
                    + 'aggregate, and sits outside every currency-paired filter until it holds a code; once saved, write it with '
                    + recordCurrencyCodeBackfillRemedy(objectName, fname)
                : ' No code is stored on this object to backfill: each row follows its parent record.';
            const prevHome = homeAmountPointersOf(prevField);
            if (prevHome !== undefined) {
                message += ` Its stored home amounts in '${prevHome.field}' and rates in '${prevHome.rateField}' were converted `
                    + `from the code '${prevPointer}' gave, and this save does not re-rate them; `
                    + (homeAmountPointersOf(nextField) !== undefined
                        ? `re-derive them from the new code with \`os migrate recompute-home-amounts --object ${objectName} --field ${fname}\``
                            + ' (a dry run; add --apply to write — a shell command, with no REST door).'
                        : 'nothing re-rates them, since the amount no longer declares homeAmount, which is what '
                            + '`os migrate recompute-home-amounts` reads.');
            }
            issues.push({ code: 'currency_field_repointed', field: fname, message });
        }
        // [ADR-0144 D5] A stored amount whose `homeAmount.rateFrom` is removed
        // or re-pointed: a row that took over the rate of the record it
        // reverses keeps that rate for now, and its next conversion takes
        // another one, so the two stop cancelling with no write that says so.
        // Raised beside `currency_field_repointed`, lifted by the same `force`,
        // reading no row. Declaring one where there was none changes no row
        // whose lookup is empty, and an amount that drops `homeAmount` itself
        // is converted no more, so neither raises it.
        const prevRateFrom = homeAmountPointersOf(prevField)?.rateFrom;
        const nextHome = homeAmountPointersOf(nextField);
        if (prevRateFrom !== undefined && nextHome !== undefined && nextHome.rateFrom !== prevRateFrom && isStored(prevField)) {
            issues.push({
                code: 'home_amount_rate_source_changed',
                field: fname,
                message: `Field '${fname}' ${nextHome.rateFrom === undefined ? `no longer takes its exchange rate from '${prevRateFrom}'` : `takes its exchange rate from '${nextHome.rateFrom}' instead of '${prevRateFrom}'`}`
                    + ' — every row already stored keeps its home amount for now, and the next write or recompute of a row that names another '
                    + `record converts it at ${nextHome.rateFrom === undefined ? 'the rate of its own document date' : 'the rate of the record the new pointer names'}, `
                    + 'so a reversal may no longer cancel the record it reverses. Check the stored rows afterwards with '
                    + `\`os migrate recompute-home-amounts --object ${objectName} --field ${fname}\` (a dry run; a shell command, with no REST door).`,
            });
        }
        // [ADR-0158 Open item 9 point 7] A stored quantity switched to
        // `unitMode: 'record'`: every stored row is now read in the unit its
        // `unitField` holds, and a quantity edited beside a blank there is
        // refused until the row holds a unit code — the twin of
        // `currency_mode_to_record`, raised whatever the code field's history
        // (already a unit code field, new in this save, or unstored before it).
        // ONE rule keeps each debt reported once: when this save also raises
        // `unit_code_field_declared` on that same `unitField` (a stored text
        // field it newly makes a code field, below), that finding names this
        // quantity among its declarers, the blanks beside it and the `""`
        // entry, so this one is not raised. Lifted by the same `force`,
        // reading no row.
        //
        // The same debt, raised under the same code: a stored `record`-mode
        // quantity whose `unitField` is re-pointed at a field that held no
        // stored unit before the save (new in it, or unstored before it).
        // Every stored row then holds its quantity beside a blank there. The
        // re-point onto a field that already was a unit code field converts
        // nothing and strands no blank the save made, so it raises nothing:
        // the sibling of `currency_field_repointed`, out of R1 (ADR-0158 Open
        // item 9). The re-point onto a stored text field is
        // `unit_code_field_declared`'s, under the same once-only rule.
        const unitField = recordUnitFieldOf(nextField);
        const prevUnitField = recordUnitFieldOf(prevField);
        const repointedOntoBlank = prevUnitField !== undefined
            && unitField !== undefined
            && prevUnitField !== unitField
            && !prevUnitCodeFields.has(unitField);
        if (repointedOntoBlank && isStored(prevField) && !declaredUnitCodeFields.has(unitField)) {
            issues.push({
                code: 'unit_mode_to_record',
                field: fname,
                message: `Field '${fname}' re-pointed its unitField from '${prevUnitField}' to '${unitField}' — '${unitField}' held no `
                    + `stored unit before this save (it is new, or was not stored), so every row already stored holds its quantity `
                    + `beside a blank '${unitField}', and no longer reads the unit '${prevUnitField}' holds; editing the quantity there `
                    + 'is refused until the row holds a unit code; once saved, write those blanks from a "" entry in the mapping of '
                    + unitCodeBackfillRemedy(objectName, unitField),
            });
        } else if (
            isStored(prevField)
            && unitField !== undefined
            && unitModeOf(prevField) !== 'record'
            && !declaredUnitCodeFields.has(unitField)
        ) {
            const unitText = prevUnitCodeFields.has(unitField)
                ? `every row already stored is read in the unit '${unitField}' holds, a unit code field already, and a quantity `
                    + `edited beside a blank '${unitField}' is refused until the row holds a unit code`
                : `'${unitField}' held no stored unit before this save (it is new, or was not stored), so every row already `
                    + `stored holds its quantity beside a blank '${unitField}', and editing the quantity there is refused until `
                    + 'the row holds a unit code';
            issues.push({
                code: 'unit_mode_to_record',
                field: fname,
                message: `Field '${fname}' switched to unitMode 'record' — ${unitText}; once saved, write those blanks from a "" `
                    + 'entry in the mapping of ' + unitCodeBackfillRemedy(objectName, unitField),
            });
        }
    }

    // [ADR-0158 Open item 9 point 7] A stored field this save makes a unit code
    // field, keyed on the CODE field as the write check is (U5 judges every
    // field `unitCodeSources` names, in `@objectstack/objectql`): whichever
    // declaration made it one — a quantity, new or stored, whose `unitField`
    // names it, a `unitField` re-pointed at it, or its own `unitMode: 'code'`
    // marker (Open item 8). Its stored text predates the declaration, and from
    // this save on every write of it must hold a unit code. A field that was a
    // unit code field before the save raises nothing, however it is declared
    // now, since nothing changes for its rows; a brand-new or unstored field
    // holds no text (a stored quantity switched to `record` over one raises
    // `unit_mode_to_record` above instead). Where a quantity names the field,
    // the message also names the blanks beside it and the `""` entry, which is
    // why `unit_mode_to_record` stands aside for this field. The sibling of
    // `currency_mode_to_record`, on the same face, lifted by the same `force`,
    // reading no row.
    for (const [codeField, declared] of declaredUnitCodeFields) {
        const how = [
            ...(declared.quantities.length > 0
                ? [`the unitField of ${declared.quantities.map((q) => `'${q}'`).join(', ')}`]
                : []),
            ...(declared.marked ? ["its own unitMode 'code'"] : []),
        ].join(' and ');
        issues.push({
            code: 'unit_code_field_declared',
            field: codeField,
            message: `Field '${codeField}' is now a unit code field (${how}) — rows already stored keep the text they were written `
                + 'with, which is no unit code until converted, and every later write of the field must hold a unit code'
                + (declared.quantities.length > 0
                    ? '; a quantity edited beside a value there that is free text or blank is refused until the row holds one; '
                        + 'once saved, convert the stored text, and write the blanks beside a quantity from a "" entry in the mapping, with '
                    : '; once saved, convert the stored text with ')
                + unitCodeBackfillRemedy(objectName, codeField),
        });
    }
    return issues;
}

/** One unique rule a save declares that the definition before it did not. */
interface NewUniqueRule {
    /** The finding's field: the field itself, or the one column of a declared index. */
    field?: string;
    /** The rule as the message names it. */
    subject: string;
    /** The declaration carrying this rule alone, as the driver's drift reading takes it. */
    fields: Record<string, unknown>;
    indexes: unknown[];
}

/** What the driver's drift reading says of one unique index the stored rows violate (`ManagedDriftEntry`, read structurally). */
interface UniqueConflictEntry {
    op?: { columns?: readonly string[] };
    uniqueConflict?: { groups: number; rows: number; atLeast: boolean };
}

const recordOf = (v: any): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/**
 * The unique rules `next` declares and `prev` did not: a field's `unique`, and
 * a declared index with `unique`. Compared by the scope each one means (a
 * field's `true` is `'organization'`), so a respelling is not a new rule and
 * a changed scope is.
 */
function newlyDeclaredUniqueRules(prev: any, next: any): NewUniqueRule[] {
    const scopeOf = (unique: unknown, bare: string): string | undefined =>
        unique === true ? bare : typeof unique === 'string' ? unique : undefined;
    const rules: NewUniqueRule[] = [];

    const prevFields = recordOf(prev?.fields);
    for (const [name, field] of Object.entries(recordOf(next?.fields))) {
        const scope = scopeOf(field?.unique, 'organization');
        if (scope === undefined || isVirtualSearchField(field)) continue;
        if (scope === scopeOf(prevFields[name]?.unique, 'organization') && !isVirtualSearchField(prevFields[name])) continue;
        rules.push({ field: name, subject: `Field '${name}'`, fields: { [name]: field }, indexes: [] });
    }

    const keyOf = (index: any): string | undefined => {
        const scope = scopeOf(index?.unique, 'global');
        return scope === undefined || !Array.isArray(index.fields) ? undefined : JSON.stringify([scope, index.fields]);
    };
    const held = new Set((Array.isArray(prev?.indexes) ? prev.indexes : []).map(keyOf));
    for (const index of Array.isArray(next?.indexes) ? next.indexes : []) {
        const key = keyOf(index);
        if (key === undefined || held.has(key)) continue;
        rules.push({
            ...(index.fields.length === 1 ? { field: index.fields[0] } : {}),
            subject: `The index on ${index.fields.map((f: string) => `'${f}'`).join(', ')}`,
            fields: {},
            indexes: [index],
        });
    }
    return rules;
}

/**
 * The unique rules a save would declare over rows that already break them.
 *
 * Saved, such a rule is in the metadata and nowhere else: the schema sync
 * cannot build the unique index over the rows, logs that, and every later
 * write is accepted as if there were no rule. So the save is refused, and ⛔
 * `force` does not lift it: `force` agrees to lose something, and here there
 * is nothing to agree to, only a rule that would not hold (ADR-0049, ADR-0120:
 * a declared unique is a real constraint or a loud refusal).
 *
 * The rows are read by the driver's own drift reading (`detectManagedDrift`,
 * ADR-0120 D4), the one the sync's log line and `os migrate plan` report from.
 * It groups by the key the index will have: the organization or company part
 * it adds, null left out or folded as the index does, and the database's own
 * text comparison. ⛔ No second count here, which could disagree with it. The
 * cost is one grouped query per NEW rule, stopped at a limit, and none on a
 * save that declares no new one.
 *
 * ⛔ The message carries counts, never a value: who may define metadata may
 * still not be allowed to read the records, or that field.
 * `field_required_no_default` counts and does not quote for the same reason.
 *
 * Nothing is asked for an object whose table another system owns (no index is
 * built there), nor on a driver without the reading (memory, MongoDB). A read
 * that fails leaves the save as it was, as every other failed read of this
 * check does, and is logged.
 *
 * That reading is of the table as it is, so a rule over a column that is still
 * to come is asked of the driver's other one (`upcomingUniqueConflicts`): a
 * field with a constant `defaultValue`, which the database writes into every
 * stored row, and a field the sync renames from an earlier one, whose rows are
 * read under the old column. A rename that carries its unique rule along
 * declares no new one.
 *
 * Asked last, when nothing else refuses the write, of an author's own save and
 * of every publish of a draft (`protocol-publish-unique-rules.ts`). A write
 * that carries a stored or packaged body over states `carriesDefinitionOver`
 * and is not asked. A rule it leaves off is reported by the schema sync's
 * `[schema-drift] … BLOCKED` line and by `os migrate plan`, and an install
 * names it in its answer ({@link uniqueRulesNotInForce}).
 */
async function uniqueOverDuplicatesFindings(
    engine: unknown,
    objectName: string,
    prev: any,
    next: any,
): Promise<Array<{ code: string; field?: string; message: string }>> {
    if (newlyDeclaredUniqueRules(prev, next).length === 0 || isFederatedObject(next)) return [];
    const findings: Array<{ code: string; field?: string; message: string }> = [];
    try {
        const driver = uniqueReadingDriver(engine, objectName);
        if (!driver) return [];
        const renamed = await declaredRenamesOf(engine as Parameters<typeof declaredRenamesOf>[0], objectName, prev, next);
        for (const { field, subject, fields, indexes } of newlyDeclaredUniqueRules(renamed.prev, next)) {
            const rule = { name: objectName, fields, indexes };
            const drift = (await driver.detectManagedDrift([rule])).find((entry) => entry.uniqueConflict !== undefined);
            const [upcoming] = drift ? [] : await driver.upcomingUniqueConflicts?.(rule, { fields: recordOf(next.fields), indexes: next.indexes }) ?? [];
            const conflict = drift?.uniqueConflict ?? upcoming?.uniqueConflict;
            if (!conflict) continue;
            findings.push({
                code: 'unique_over_duplicates', // adr0112-ok: D6 field-addressed finding code of the refusal's issues[], not an error.code
                ...(field !== undefined ? { field } : {}),
                message: uniqueOverDuplicatesMessage(subject, conflict, drift?.op?.columns ?? upcoming?.columns ?? []),
            });
        }
    } catch (error) {
        console.warn(
            `[Protocol] object '${objectName}': reading whether its rows already break a new unique rule failed `
            + `(${(error as { message?: string } | null)?.message ?? String(error)}); the write is not checked for it.`,
        );
    }
    return findings;
}

/** The driver members the unique rule check asks (`SqlDriver`); only the first decides whether a driver has the reading. */
interface UniqueReadingDriver {
    detectManagedDrift(objects: unknown[]): Promise<UniqueConflictEntry[]>;
    upcomingUniqueConflicts?(rule: unknown, object: unknown): Promise<Array<{ columns: readonly string[]; uniqueConflict: NonNullable<UniqueConflictEntry['uniqueConflict']> }>>;
}

/** The object's driver when it can read which unique rules its rows break, else `undefined`. */
function uniqueReadingDriver(engine: unknown, objectName: string): UniqueReadingDriver | undefined {
    const driver = (engine as { getDriverForObject?: (name: string) => unknown } | undefined)?.getDriverForObject?.(objectName);
    return typeof (driver as Partial<UniqueReadingDriver> | undefined)?.detectManagedDrift === 'function' ? driver as UniqueReadingDriver : undefined;
}

/** One declared unique rule the database does not keep, because the stored rows repeat its key. */
export interface UniqueRuleNotInForce {
    /** The field the rule is on, or the one column of a declared index. */
    field?: string;
    /** One sentence: the rule, how many rows repeat it, and that it is not in force. Counts, never a value. */
    message: string;
}

/**
 * The unique rules `declaration` carries for the object `objectName` that the
 * database does not keep now, because stored rows repeat the key: what an
 * install names, asked AFTER its schema sync. `declaration` is what the
 * installed package declares (an object's body, or an extension's), so a rule
 * somebody else declared on the object is not named. An unmanaged copy hands
 * over the whole object as it is served under its new name, so every rule on
 * that object is asked, whoever declared it.
 *
 * One reading for the object, and one more per rule only when that one found a
 * conflict. Empty for an object without a unique rule, for one whose table
 * another system owns, and on a driver without the reading. Rejects when the
 * database cannot be read: the caller says that it does not know.
 */
export async function uniqueRulesNotInForce(engine: unknown, objectName: string, declaration: unknown): Promise<UniqueRuleNotInForce[]> {
    const rules = newlyDeclaredUniqueRules(undefined, declaration);
    if (rules.length === 0) return [];
    const served = (engine as { registry?: { getObject?: (name: string) => unknown } } | undefined)?.registry?.getObject?.(objectName);
    const driver = isFederatedObject((served ?? declaration) as any) ? undefined : uniqueReadingDriver(engine, objectName);
    if (!driver) return [];
    const conflictOf = async (fields: unknown, indexes: unknown) =>
        (await driver.detectManagedDrift([{ name: objectName, fields, indexes }])).find((entry) => entry.uniqueConflict !== undefined);
    const all = Object.assign({}, ...rules.map((rule) => rule.fields));
    if (!await conflictOf(all, rules.flatMap((rule) => rule.indexes))) return [];
    const out: UniqueRuleNotInForce[] = [];
    for (const { field, subject, fields, indexes } of rules) {
        const hit = await conflictOf(fields, indexes);
        if (!hit?.uniqueConflict) continue;
        out.push({
            ...(field !== undefined ? { field } : {}),
            message: `${subject} of '${objectName}' is declared unique, and the rule is not in force: `
                + `${repeatedRowsText(hit.uniqueConflict, hit.op?.columns ?? [])}.`,
        });
    }
    return out;
}

/**
 * The served object as it is, and as saving `extension` over it would leave
 * it: what {@link uniqueOverDuplicatesFindings} compares for an
 * `object_extension` save. An extension adds fields and indexes and patches
 * the fields it names, as the registry merges it. `undefined` when no object
 * of that name is served.
 *
 * A field the live extension of `packageId` adds and this one does not leaves
 * the object, unless another layer declares it too: a field that declares
 * `renamedFrom` takes over only a key the object no longer has.
 */
function extendedObjectChange(registry: unknown, objectName: string, extension: any, packageId?: string | null): { prev: any; next: any } | undefined {
    const reads = registry as { getObject?: (name: string) => unknown; getObjectContributors?: (name: string) => readonly any[] } | undefined;
    const served = reads?.getObject?.(objectName) as any;
    if (!served || typeof served !== 'object') return undefined;
    const fields = { ...recordOf(served.fields) };
    const layers = packageId ? reads?.getObjectContributors?.(objectName) ?? [] : [];
    const isReplaced = (layer: any) => layer?.ownership === 'extend' && layer.packageId === packageId;
    for (const name of layers.filter(isReplaced).flatMap((layer) => Object.keys(recordOf(layer.definition?.fields)))) {
        if (!layers.some((layer) => !isReplaced(layer) && name in recordOf(layer?.definition?.fields))) delete fields[name];
    }
    for (const [name, field] of Object.entries(recordOf(extension?.fields))) fields[name] = { ...fields[name], ...field };
    const indexes = [served.indexes, extension?.indexes].flatMap((list) => (Array.isArray(list) ? list : []));
    return { prev: served, next: { ...served, fields, indexes } };
}

/** The prose of one {@link uniqueOverDuplicatesFindings} finding. */
function uniqueOverDuplicatesMessage(
    subject: string,
    conflict: { groups: number; rows: number; atLeast: boolean },
    columns: readonly string[],
): string {
    return `${subject} cannot be unique yet: ${repeatedRowsText(conflict, columns)}, so the rule would not be in force.`;
}

/** How many stored rows repeat a unique key, in words. */
function repeatedRowsText(
    { groups, rows, atLeast }: { groups: number; rows: number; atLeast: boolean },
    columns: readonly string[],
): string {
    const floor = atLeast ? 'at least ' : '';
    return `the stored rows already hold ${floor}${groups} ${groups === 1 ? 'group' : 'groups'} of duplicates (${floor}${rows} rows)`
        + (columns.length > 1 ? `, counted by ${columns.map((c) => `'${c}'`).join(' and ')} together` : '');
}

/** A field's `unitConfig.unitMode`, as written. */
function unitModeOf(field: any): unknown {
    return field?.unitConfig?.unitMode;
}

/** A `record`-mode quantity's `unitField` pointer, exactly as written; else undefined. */
function recordUnitFieldOf(field: any): string | undefined {
    const config = field?.unitConfig;
    return field?.type === 'number' && config?.unitMode === 'record' && typeof config.unitField === 'string' && config.unitField !== ''
        ? config.unitField
        : undefined;
}

/**
 * [ADR-0158 U4] The unit code fields a field map declares, each with what
 * declares it: the `record`-mode quantities whose `unitField` names it, and
 * whether it carries its own `unitMode: 'code'` marker (Open item 8). The same
 * reading as `@objectstack/objectql`'s `unitCodeSources`, which the write check
 * judges by; kept here because this package sits below the engine, as
 * `recordCurrencyPointerOf` mirrors `recordCurrencyFieldOf`.
 */
function unitCodeFieldsOf(fields: Record<string, any>): Map<string, { quantities: string[]; marked: boolean }> {
    const out = new Map<string, { quantities: string[]; marked: boolean }>();
    const entry = (name: string) => {
        let hit = out.get(name);
        if (!hit) out.set(name, (hit = { quantities: [], marked: false }));
        return hit;
    };
    for (const [name, field] of Object.entries(fields)) {
        if (field === null || typeof field !== 'object') continue;
        const pointer = recordUnitFieldOf(field);
        if (pointer !== undefined) entry(pointer).quantities.push(name);
        else if (field.type === 'text' && unitModeOf(field) === 'code') entry(name).marked = true;
    }
    return out;
}

/**
 * [ADR-0158 Open item 9 point 7] The stored fields a save newly makes unit code
 * fields, each with what declares it: a code field after the save that was
 * none before, is stored on the previous definition, and is still declared.
 * One predicate, read by both unit findings, so `unit_code_field_declared` and
 * the `unit_mode_to_record` it stands in for cannot disagree on a field.
 */
function newlyDeclaredUnitCodeFieldsOf(
    prevFields: Record<string, any>,
    nextFields: Record<string, any>,
    prevUnitCodeFields: Map<string, { quantities: string[]; marked: boolean }>,
    isStored: (field: any) => boolean,
): Map<string, { quantities: string[]; marked: boolean }> {
    const out = new Map<string, { quantities: string[]; marked: boolean }>();
    for (const [codeField, declared] of unitCodeFieldsOf(nextFields)) {
        if (prevUnitCodeFields.has(codeField)) continue;
        const prevField = prevFields[codeField];
        if (!prevField || !isStored(prevField) || !(codeField in nextFields)) continue;
        out.set(codeField, declared);
    }
    return out;
}

/**
 * [ADR-0158 Open item 9 point 7] The run that converts a unit code field's
 * stored free text into codes: the CLI command, then the tenant-admin REST
 * door beside it, as `recordCurrencyCodeBackfillRemedy` names the currency
 * one. The engine's refusal of a resting value names the same run
 * (`@objectstack/objectql`, `unitCodeBackfillRemedy`).
 */
function unitCodeBackfillRemedy(objectName: string, fieldName: string): string {
    return `\`os migrate unit-codes --object ${objectName} --field ${fieldName} --map-file <mapping file>\``
        + ' (a dry run listing each stored value with its row count; add --apply to write), or, with no shell, as an '
        + `organization admin with \`POST /api/v1/meta/_migrate-unit-codes\` and the body \`{ "object": "${objectName}", "field": `
        + `"${fieldName}", "mapping": { "<stored text>": "<unit code>" } }\``
        + ' (a preview of your current organization\'s rows; add "apply": true to write).';
}

/**
 * [ADR-0144, ruling 6492000994] The explicit code backfill a record-mode
 * amount's blank code is written with: the CLI command, then the tenant-admin
 * REST door beside it. One text, shared by `currency_mode_to_record` and
 * `currency_field_repointed`, so the two findings cannot drift apart on it.
 */
function recordCurrencyCodeBackfillRemedy(objectName: string, fieldName: string): string {
    return `\`os migrate record-currency-codes --object ${objectName} --field ${fieldName} --code <ISO 4217 code>\``
        + ' (a dry run; add --apply to write), or, with no shell, as an organization admin with '
        + `\`POST /api/v1/meta/_migrate-record-currency-codes\` and the body \`{ "object": "${objectName}", "field": "${fieldName}", "code": "<ISO 4217 code>" }\``
        + ' (a preview of your current organization\'s rows; add "apply": true to write).';
}

/** A `record`-mode currency field's `currencyField` pointer, exactly as written; else undefined. */
function recordCurrencyPointerOf(field: any): string | undefined {
    if (field?.type !== 'currency') return undefined;
    const config = field.currencyConfig;
    return config?.currencyMode === 'record' && typeof config.currencyField === 'string' && config.currencyField !== ''
        ? config.currencyField
        : undefined;
}

/**
 * [ADR-0144 D2, amended] The `master_detail` field a two-segment
 * `PARENT_FIELD.CODE_FIELD` pointer follows, or undefined for a sibling name.
 */
function recordCurrencyPathParentOf(pointer: string): string | undefined {
    const dot = pointer.indexOf('.');
    return dot > 0 ? pointer.slice(0, dot) : undefined;
}

/** The stored `homeAmount` columns a currency field declares (ADR-0144 D5), or undefined. */
function homeAmountPointersOf(field: any): { field: string; rateField: string; rateFrom?: string } | undefined {
    const home = field?.currencyConfig?.homeAmount;
    return home && typeof home === 'object' && typeof home.field === 'string' && typeof home.rateField === 'string'
        ? { field: home.field, rateField: home.rateField, ...(typeof home.rateFrom === 'string' ? { rateFrom: home.rateFrom } : {}) }
        : undefined;
}

/**
 * [commit 82cb6e849] The remedy clause the Phase 3a-destructive refusal ends with — one
 * sentence per FACE, because the mechanism that lifts the refusal is not the
 * same on every door that raises it.
 *
 * The refusal is raised in ONE place ({@link ObjectStackProtocolImplementation.saveMetaItem}'s
 * Phase 3a-destructive gate) and is quoted onto whatever response the caller's
 * catch builds, so the clause used to read `re-submit with ?force=true to
 * proceed.` on every face. That is correct prose for exactly one of them —
 * `PUT /api/v1/meta/:type/:name`, whose route reads `?force` and threads it
 * into the request — and a caller on any OTHER face who does what the sentence
 * says gets the identical refusal back.
 *
 * MEASURED on the face this card was filed on: `POST /packages/:id/duplicate`
 * accepts `targetPackageId`, `targetName`, `targetNamespace`, `organizationId`
 * and `actor` — no `force`, in the query string or the body — and
 * {@link ObjectStackProtocolImplementation.duplicatePackage}'s own request type
 * has no `force` field either, so its internal `saveMetaItem` call cannot carry
 * one. There is nothing on that door for the caller to set.
 *
 * ⛔ What is repaired is the CLAUSE, not the door. Giving the duplicate route a
 * `force` would widen a public surface and is a contract decision, deliberately
 * NOT taken here. Nor is the clause deleted on that face: commit 809e61221 measured that
 * `duplicatePackage`'s `failed[].error` is the SOLE carrier of this
 * prescription, so deleting the remedy there deletes it from the wire outright.
 * Each face therefore states the remedy it actually has.
 *
 * ⚠️ An absent `face` renders the `?force=true` wording, byte-identical to what
 * every face carried before. That default is right on BOTH REST `PUT` doors and
 * on nothing else that reaches this gate today — see the `[#11095]` section of
 * `protocol.destructive-409-face-inventory.test.ts` for the full inventory.
 *
 * ## [#11095] The two doors commit 82cb6e849 left open, and why they were split
 *
 * Commit 82cb6e849's note recorded two further faces that reached this gate and never
 * threaded `force`, and filed the disposition as a contract question rather
 * than guessing it. The ruling was a SPLIT — one door repaired by threading the
 * parameter, the other by telling the truth — and the split is the decision,
 * not an accident of convenience:
 *
 *  - `@objectstack/rest`'s compound-name `PUT /meta/:type/:a/:b` now THREADS
 *    `?force=true`, so the default clause became TRUE there instead of being
 *    reworded. That half is #7019's ruling applied once more, with its reason:
 *    the compound route is "word for word the same operation" as its
 *    single-segment twin — one generic `saveMetaItem` reached by a name spelled
 *    in two segments — and gating only the single-segment door was MEASURED to
 *    leave the compound one a bypass of it. Every divergence found between the
 *    pair since has been closed for that same reason (#6603/#7019's capability
 *    gate, #8805's write-side organization, #7035's 501 envelope). One door
 *    reading `?force` and its literal twin ignoring it was the same shape.
 *  - `@objectstack/runtime`'s dispatcher `PUT /meta` does NOT gain `force`, and
 *    states `'meta-dispatch'` below instead. It has no twin precedent and a
 *    different call shape: that branch is reached with a path, a method and a
 *    body — there is no query string on the transport at all, so `?force=true`
 *    names a slot that does not exist rather than one that was forgotten. Its
 *    clause says so, and prescribes what a caller can actually do there.
 *
 * ⛔ Do not "harmonise" these two later by giving the dispatcher a `force`
 * field. The compound door's parity argument is a statement about ONE pair of
 * routes that spell one name two ways; it is not a general licence, and the
 * dispatcher is not the third member of that pair.
 *
 * ## [#21841] The external-table import, and why it went the dispatcher's way
 *
 * "Import as Object" (`@objectstack/service-datasource`) saves through this
 * gate since #21788, so a re-import that would shrink an object it created is
 * refused here and relayed as `400 EXTERNAL_IMPORT_ERROR`. The import route
 * reads no `force`, so the default clause sent that caller round in a circle.
 * It states `'external-import'` and gets a clause of its own rather than a
 * `force`, for the reasons the dispatcher did and one more: the route has no
 * twin that reads `?force`, and no first-party caller re-imports through it
 * (the console's import dialog saves its draft through
 * `PUT /api/v1/meta/object/:name`, the very door this clause names), so a
 * `force` there would be a new capability with nothing pulling on it. Unlike
 * the dispatcher, a door that DOES read `?force` exists for the same item, so
 * the clause names it instead of only telling the caller to reconcile.
 *
 * ⛔ Same warning as above: the import is not a twin of the `PUT` door, and
 * giving it a `force` to "match" would be a new surface, not a repair.
 */
/**
 * [commit 82cb6e849 / commit d806081dd] Which write door a `saveMetaItem` refusal is being
 * rendered FOR. Stated by the SERVER — either by the protocol's own internal
 * call ({@link ObjectStackProtocolImplementation.duplicatePackage}) or by the
 * in-process HTTP boundary that owns the response envelope — never by a remote
 * caller: no write door spreads a request body into the `saveMetaItem` request
 * object, so there is no path for a client to smuggle a face in (pinned in
 * both face-inventory suites).
 *
 * Two refusals read this, and they read it for DIFFERENT questions:
 *
 *  - {@link destructiveChangeRemedy} (409) — which remedy actually exists on
 *    this door;
 *  - {@link specValidationFindings} (422) — whether a structured `issues[]`
 *    channel reaches the consumer beside the message.
 *
 * A door therefore answers both questions by naming itself once, and neither
 * switch may assume the other's default. `'meta-envelope'` deliberately keeps
 * the 409's `?force=true` wording (it is both REST `PUT` doors' genuine remedy,
 * since #11095 threaded the parameter on the compound-name twin) while changing
 * the 422's clause.
 *
 * ⚠️ [#11095] `'meta-dispatch'` is the first face that differs from another on
 * ONE of the two questions and agrees with it on the other: the runtime
 * dispatcher carries `issues[]` structurally exactly as the REST doors do
 * (`errorFromThrown` → `details.issues`), so its 422 clause is `'meta-envelope'`'s,
 * while its 409 clause must differ because that door has no `force` to name.
 * That is the two-switch independence this comment asserts, arriving as a real
 * case rather than a hypothetical — which is why {@link specValidationFindings}
 * lists the two faces on one `case` instead of letting `'meta-dispatch'` fall
 * to a default that was never written for it.
 *
 * ⚠️ [#21841] `'external-import'` differs from `'meta-dispatch'` on that SAME
 * second question, in the other direction: the import route relays a refusal
 * as `sendError(res, 400, 'EXTERNAL_IMPORT_ERROR', message)` and nothing else,
 * so no `issues[]` reaches its caller and the message is the sole carrier of
 * the findings. It therefore stays OUT of {@link specValidationFindings}'
 * trimming case and keeps the full-prose default — the polarity that comment
 * defends, working as designed for a door added after it.
 *
 * ⚠️ [ADR-0131 D6] `'package-unmanaged-import'` is stated by
 * {@link ObjectStackProtocolImplementation.importUnmanagedPackage}, the
 * `unmanaged` install mode's copy-once import, for every item it writes. Its
 * refusal is relayed by that verb's own thrown error. The thrown value does
 * forward the save door's `issues` (the rollback keeps the cause's code,
 * status and issues), but the one door that calls the verb —
 * `POST /api/v1/marketplace/install-local` with `installMode: 'unmanaged'`
 * (`@objectstack/cloud-connection`) — answers with the message, the code and
 * `details` only, so no `issues[]` reaches its caller beside the message and
 * the message is the sole carrier of the findings: it keeps the full-prose
 * default on the 422, the polarity `'external-import'` keeps for the same
 * reason. A door that starts relaying `issues` moves this face into
 * {@link specValidationFindings}' trimming case in the same change. Its 409
 * clause is its own: the import accepts no `force`, and it writes only names
 * no environment row held when it began.
 */
export type MetadataWriteFace =
    | 'package-duplicate'
    | 'meta-envelope'
    | 'meta-dispatch'
    | 'external-import'
    | 'package-unmanaged-import';

function destructiveChangeRemedy(
    face: MetadataWriteFace | undefined,
    name: string,
): string {
    switch (face) {
        case 'package-duplicate':
            // The duplicate-AGAIN workflow: the target namespace already holds
            // the renamed item this copy is about to overwrite. Both remedies
            // are things the caller can actually do on THIS door — choose a
            // free target namespace, or make the collision non-destructive.
            return `this copy cannot be forced: the duplicate door accepts no \`force\`. `
                + `Duplicate into a target namespace that does not already hold '${name}', `
                + `or reconcile that item with the source first.`;
        case 'meta-dispatch':
            // [#11095] The runtime dispatcher's `/meta` PUT. Unlike the two REST
            // `PUT` doors — which read `?force` off a query string and, since
            // this card, BOTH thread it — this branch is reached with a path, a
            // method and a body and nothing else. `?force=true` does not name a
            // parameter this door forgot to read; it names a channel the
            // transport does not have, which is why threading it here would be
            // a new surface rather than a repair, and was ruled out.
            //
            // Both clauses are things the caller can do on THIS door: send a
            // body that does not drop what the stored item still carries, or go
            // and reconcile that item first. Same grammar as the duplicate face
            // above — name the door, deny the mechanism, then prescribe.
            return `this save cannot be forced: the dispatcher's \`PUT /meta\` accepts no \`force\`. `
                + `Re-submit '${name}' with a body that keeps the fields and types named above, `
                + `or reconcile that stored item first.`;
        case 'external-import':
            // [#21841] "Import as Object" (`@objectstack/service-datasource`),
            // relayed by the import route as `400 EXTERNAL_IMPORT_ERROR`. That
            // route reads no `force` and was deliberately not given one (see the
            // section above `MetadataWriteFace`). Both remedies are things the
            // caller can do from where they stand: import the table under a
            // name nothing stores yet, or save the changed definition through
            // the metadata door, which reads `?force=true` for this very item
            // and is where a destructive change is acknowledged on purpose.
            // Same grammar as the two faces above — name the door, deny the
            // mechanism, then prescribe.
            return `this import cannot be forced: the external-table import route accepts no \`force\`. `
                + `Import the table under a new \`name\`, or save the changed definition of '${name}' `
                + `through \`PUT /api/v1/meta/object/${name}?force=true\`, which accepts the destructive change on purpose.`;
        case 'package-unmanaged-import':
            // [ADR-0131 D6] The `unmanaged` install mode's copy-once import.
            // It refuses every name an environment row already holds before
            // it writes anything, so reaching this gate means a row appeared
            // under the name while the import ran. The import accepts no
            // `force`; what the caller can do is reconcile the item that
            // appeared, then import again. What became of the base is the
            // verb's own sentence around this one, which it writes only once
            // it has read the rollback's outcome — never claimed here. Same
            // grammar as the faces above — name the door, deny the mechanism,
            // then prescribe.
            return `this import cannot be forced: the unmanaged install accepts no \`force\`. `
                + `Reconcile the environment item '${name}' that appeared while the import ran, then install again.`;
        default:
            return 're-submit with ?force=true to proceed.';
    }
}

/**
 * The first and the last clause of a `409 DESTRUCTIVE_CHANGE` message over
 * `issues`. A `unique_over_duplicates` finding is not lifted by `force`
 * on any face, so where there is one the message never prescribes it.
 */
function destructiveRefusalFrame(
    issues: ReadonlyArray<{ code: string }>,
    face: MetadataWriteFace | undefined,
    type: string,
    name: string,
    act: 'save' | 'publish' = 'save',
): { lead: string; remedy: string } {
    const unenforceable = issues.filter((i) => i.code === 'unique_over_duplicates').length; // adr0112-ok: D6 field-addressed finding code of the refusal's issues[], not an error.code
    const lead = unenforceable === issues.length
        ? `${type}/${name} was not ${act === 'publish' ? 'published' : 'saved'}`
        : `${type}/${name} would drop or transform existing data`;
    if (unenforceable === 0) return { lead, remedy: destructiveChangeRemedy(face, name) };
    return {
        lead,
        remedy: 'a unique rule over rows that break it cannot be forced: `force` does not lift this refusal. '
            + (act === 'publish'
                ? 'Change or delete the repeated rows, then publish again, or take the unique rule out of the draft.'
                : 'Change or delete the repeated rows, then save again, or save without the unique rule.'),
    };
}

/** The `409 DESTRUCTIVE_CHANGE` refusal of the save, or the publish of a draft, `request`, over `issues`. */
function destructiveRefusalError(
    issues: ReadonlyArray<{ code: string; field?: string; message: string }>,
    request: { type: string; name: string; writeFace?: MetadataWriteFace },
    act: 'save' | 'publish' = 'save',
): Error {
    // [commit 809e61221] Deliberately NOT trimmed to a headline, and
    // this is a MEASURED verdict rather than an oversight —
    // the same one the sibling `INVALID_METADATA` message
    // below carries, reached the same way (#10524's
    // declare-then-trim order).
    //
    // The message restates what `err.issues` already
    // carries, so a console rendering both channels shows
    // every finding twice. The trim is nonetheless refused,
    // because the face inventory says the message is a SOLE
    // CARRIER on one of the faces that quote it:
    // `duplicatePackage`'s `failed[].error`, which reports
    // per-item failures as DATA on a **200** (`POST
    // /packages/:id/duplicate`). No HTTP boundary is
    // involved there, so `details.issues` never exists; the
    // array is typed inline as `{ type, name, error }` with
    // no `issues` slot; and unlike `publishPackageDrafts` —
    // whose `failed[]` commit a79bd3561 could extend because it HAS a
    // response schema — `duplicatePackage` has none in
    // `packages/spec` at all. Declaring a channel there is a
    // spec change, and until it lands a trim would delete
    // the prescription from that wire.
    //
    // ⚠️ Reaching that face is not the obvious case: a
    // duplicate re-namespaces objects, so the target name
    // usually does not exist and this gate is skipped
    // entirely. It fires on the duplicate-AGAIN workflow,
    // where the target namespace already holds the renamed
    // object. Measured, not argued —
    // `protocol.destructive-409-face-inventory.test.ts`
    // carries the whole inventory and pins this face.
    //
    // ⛔ Whatever else a future trim does, the remedy
    // clause below must survive it: this is a
    // risk-acknowledgement refusal, not a validation one,
    // and no structured channel on any face carries the
    // remedy.
    //
    // [commit 82cb6e849] Which remedy that IS depends on the face —
    // `?force=true` names a query parameter only the
    // single-segment REST `PUT` reads, and prescribing it
    // to a caller who has no way to set it sends them in a
    // circle. See {@link destructiveRefusalFrame}.
    const summary = issues.slice(0, 3).map((i) => i.message).join('; ');
    const { lead, remedy } = destructiveRefusalFrame(issues, request.writeFace, request.type, request.name, act);
    const err = new Error(
        `${lead}: ${summary}`
        + (issues.length > 3 ? ` (+${issues.length - 3} more)` : '')
        + ` — ${remedy}`
    );
    (err as any).code = 'DESTRUCTIVE_CHANGE';
    (err as any).status = 409;
    (err as any).issues = issues;
    return err;
}

/**
 * What a write that carries a stored or packaged body over states for an
 * object or an object extension, so that its unique rules are not judged as
 * newly declared ({@link uniqueOverDuplicatesFindings}). Nothing for another
 * type: there `carriesDefinitionOver` also means that the item was taken out
 * of another address by the same step.
 */
function carriedObjectBody(singularType: string): { carriesDefinitionOver?: true } {
    return singularType === 'object' || singularType === 'object_extension' ? { carriesDefinitionOver: true } : {};
}

// Shared with `protocol.ts` and the sibling preamble modules; module-private before the move.
export { carriedObjectBody, destructiveChangeRemedy, destructiveRefusalError, destructiveRefusalFrame, detectDestructiveObjectChanges, diffShallow, extendedObjectChange, uniqueOverDuplicatesFindings };
