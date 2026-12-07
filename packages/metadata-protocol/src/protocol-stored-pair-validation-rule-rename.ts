// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling 7411414171 (B), term (3) as amended by reading 7415462403] The
 * stored pass that renames a customer's validation rule written before the
 * rule-name judge existed: in a stored `object_extension` row bound to a
 * `.custom` package, a rule the extension adds to another package's object
 * under a name that does not end in `__c` is renamed `NAME` → `NAME__c`.
 *
 * ## Why a stored pass, and why here
 *
 * The save, publish and restore doors refuse such a rule
 * ({@link judgePairValidationRuleNames}), so a row stored before that refusal
 * keeps it: a held copy (a package ships the name) is left out of the fold and
 * does not run, and every later save of the extension (Studio's Fields tab
 * included, which sends the whole body) answers `400 VALIDATION_ERROR` until
 * someone renames the rule by hand. An ADR-0087 D2 conversion cannot carry the
 * rename: it sees a stored body without its row's `package_id`, so it cannot
 * tell a customer's `.custom` row from a vendor's. The operator-run stored
 * pass reads each row with its binding, so it is the vehicle:
 * `ObjectStackProtocolImplementation.migrateStoredMetadata`
 * (`os migrate meta --stored`, `POST /api/v1/meta/migrate-stored`) asks
 * {@link renameStoredPairValidationRules} of every `object_extension` row and
 * re-saves a renamed one through the save door, which judges it as it judges
 * any edit.
 *
 * ## What it renames, and what it leaves
 *
 * The rules the save door's judge refuses, read off that judge, ⛔ never a
 * second reading:
 *
 *  - `unsuffixed_in_pair` and `held_by_package` with a name not ending in
 *    `__c`: renamed to `NAME__c`, the prescription both refusals print;
 *  - `held_by_package` with a name already ending in `__c`: left as stored, a
 *    TODO — the new name is the author's to choose;
 *  - a rename whose `NAME__c` a package rule holds, or another rule of the same
 *    extension already carries (or a second rename would take): left as
 *    stored, a TODO naming the clash.
 *
 * A row bound to a package that is not `.custom` (a vendor's), an extension of
 * the package's own object, a rule with no string name, and authored source
 * are never touched. Idempotent: a renamed rule ends in `__c`, so a second run
 * finds nothing. Every rename is one notice on the row, under the D3 entry
 * that announced the narrowing ({@link PAIR_VALIDATION_RULE_RENAME_ID}).
 *
 * Only the rule's `name` changes. Other references to it (a translation key
 * spelled with the rule name, a report) are not rewritten; the notice says so.
 *
 * Pure: no I/O, no throw; copy-on-write (an untouched body is returned as is).
 */

import { EXTENSION_FIELD_SUFFIX, isExtensionFieldName } from '@objectstack/spec/data';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import { OBJECT_EXTENSION_TYPE, judgePairValidationRuleNames, packageRuleHolders } from './protocol-object-extension-item.js';
import type { StoredMigrationNotice, StoredMigrationTodo } from './stored-migration.js';

/** The D3 entry that announced the narrowing; each rename and each TODO is filed under it. */
export const PAIR_VALIDATION_RULE_RENAME_ID = 'pair-validation-rule-suffix';

const SURFACE = 'object_extension.validations.name';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the pass reads besides the body: the row's binding and the registry's answers. */
export interface StoredPairRuleRenameSubject {
    /** The row's `package_id`. Not a `.custom` package ⇒ nothing is renamed. */
    packageId: string | null | undefined;
    /**
     * The rules other packages ship for `object`, by name, each with its
     * holder (`packageRuleHolders` over the registry's contributors). Absent,
     * or answering `undefined` ⇒ no package rule is known: only the suffix is
     * judged, and no clash with a package rule is seen.
     */
    packageRulesOf?: (object: string) => ReadonlyMap<string, string | undefined> | undefined;
    /** Whether the row's package owns `object`: its own object's rules are not judged. */
    ownsObject?: (object: string) => boolean;
}

/** What the pass made of one row: the body to store, a notice per rename, a TODO per rule it left. */
export interface StoredPairRuleRenameResult {
    /** The renamed body, or the stored one itself when nothing was renamed. */
    item: unknown;
    notices: StoredMigrationNotice[];
    todos: StoredMigrationTodo[];
}

/**
 * Rename, in one stored `object_extension` body bound to `subject.packageId`,
 * every customer rule the rule-name judge refuses whose `NAME__c` is free.
 */
export function renameStoredPairValidationRules(
    body: unknown,
    subject: StoredPairRuleRenameSubject,
): StoredPairRuleRenameResult {
    const unchanged: StoredPairRuleRenameResult = { item: body, notices: [], todos: [] };
    const { packageId } = subject;
    if (typeof packageId !== 'string' || !isCustomizationPackage(packageId)) return unchanged;
    if (!isRecord(body) || typeof body.extend !== 'string' || !Array.isArray(body.validations)) return unchanged;
    const object = body.extend;
    const refused = judgePairValidationRuleNames({
        packageId,
        objectExtensions: [body],
        ...(subject.packageRulesOf ? { packageRulesOf: subject.packageRulesOf } : {}),
        ...(subject.ownsObject ? { ownsObject: subject.ownsObject } : {}),
    });
    if (refused.length === 0) return unchanged;

    const rules = body.validations as unknown[];
    const held = subject.packageRulesOf?.(object);
    // Every name the extension's rules carry, and each target a rename below takes.
    const taken = new Set<string>();
    for (const rule of rules) {
        if (isRecord(rule) && typeof rule.name === 'string') taken.add(rule.name);
    }
    const renamed = [...rules];
    const result: StoredPairRuleRenameResult = { item: body, notices: [], todos: [] };
    for (const refusal of refused) {
        const index = Number(/validations\[(\d+)\]\.name$/.exec(refusal.path)?.[1]);
        const rule = rules[index];
        if (!isRecord(rule)) continue;
        const name = refusal.name;
        const path = `validations[${index}].name`;
        const todo = (reason: string, message: string) => result.todos.push({
            conversionId: PAIR_VALIDATION_RULE_RENAME_ID, surface: SURFACE, from: name, path, reason, message,
        });
        if (isExtensionFieldName(name)) {
            todo(
                `the name already ends in \`${EXTENSION_FIELD_SUFFIX}\` and ${refusal.holder ? `package '${refusal.holder}'` : 'a package'} `
                    + 'ships a rule under it, so no suffix makes it the customer\'s own: the new name is the author\'s to choose',
                `Validation rule '${name}' on object '${object}' in package '${packageId}' is not renamed: give it a name of `
                    + `its own ending in \`${EXTENSION_FIELD_SUFFIX}\` and save the extension. Until then the package's rule `
                    + 'runs and this one does not.',
            );
            continue;
        }
        const target = `${name}${EXTENSION_FIELD_SUFFIX}`;
        const clash = held?.has(target)
            ? `package '${held.get(target) ?? 'unknown'}' ships a rule named '${target}'`
            : taken.has(target) ? `the extension already carries a rule named '${target}'` : undefined;
        if (clash !== undefined) {
            todo(
                `${clash}, so renaming '${name}' to '${target}' would clash with it: the new name is the author's to choose`,
                `Validation rule '${name}' on object '${object}' in package '${packageId}' is not renamed: ${clash}. Give it `
                    + `another name of its own ending in \`${EXTENSION_FIELD_SUFFIX}\` and save the extension.`,
            );
            continue;
        }
        taken.add(target);
        renamed[index] = { ...rule, name: target };
        result.notices.push({
            conversionId: PAIR_VALIDATION_RULE_RENAME_ID,
            surface: SURFACE,
            from: name,
            to: target,
            path,
            message: `Validation rule '${name}' on object '${object}' in package '${packageId}' is renamed '${target}': a `
                + `rule a \`.custom\` package adds ends in \`${EXTENSION_FIELD_SUFFIX}\`, so a package's next version can `
                + `never take its name${refusal.rule === 'held_by_package' ? ', and the renamed rule runs beside the package\'s rule of the old name' : ''}. `
                + 'A translation key or report that spells the old name is not rewritten.',
        });
    }
    if (result.notices.length > 0) result.item = { ...body, validations: renamed };
    return result;
}

/** The registry members the pass reads, as `ObjectExtensionRegistry` declares them. */
export interface StoredPairRuleRenameRegistry {
    getObjectContributors?(name: string): Array<{ packageId: string; ownership: string; definition?: unknown }>;
    getObjectOwner?(name: string): { packageId: string | undefined; definition?: unknown } | undefined;
}

/**
 * The stored-migration pass's step: `converted` (the row's body after the
 * conversion chain, with its notices and TODOs) with the renames of
 * {@link renameStoredPairValidationRules} applied, when the row is an
 * `object_extension`; every other row is handed back as is. Package rules and
 * the owner are read off `registry` as the save door reads them
 * (`packageRuleHolders`).
 */
export function withStoredPairRuleRenames<
    T extends { item: unknown; notices: StoredMigrationNotice[]; todos: StoredMigrationTodo[] },
>(
    converted: T,
    row: { type: string; packageId: string | null },
    registry: StoredPairRuleRenameRegistry | undefined,
): T {
    if (row.type !== OBJECT_EXTENSION_TYPE) return converted;
    const binding = row.packageId;
    const renamed = renameStoredPairValidationRules(converted.item, {
        packageId: binding,
        packageRulesOf: (object) => (typeof binding === 'string'
            ? packageRuleHolders(registry?.getObjectContributors?.(object), binding)
            : undefined),
        ownsObject: (object) => registry?.getObjectOwner?.(object)?.packageId === binding,
    });
    if (renamed.notices.length === 0 && renamed.todos.length === 0) return converted;
    return {
        ...converted,
        item: renamed.item,
        notices: [...converted.notices, ...renamed.notices],
        todos: [...converted.todos, ...renamed.todos],
    };
}
