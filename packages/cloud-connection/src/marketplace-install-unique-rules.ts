// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The install door's warning for a unique rule that is not in force.
 *
 * An install is not refused when the records here already repeat a value its
 * files declare unique: whoever installs the file did not write the rule, and
 * the rest of the package is usable. The database then cannot build the index,
 * so every later duplicate is accepted under a rule the page shows as Unique.
 * This module says which rule that is: one `advisories` element each on the
 * install's answer, whichever kind of install it was, and one log line.
 *
 * ⛔ Nothing is counted here. The reading is the save door's
 * (`uniqueRulesNotInForce`), asked after the install's schema sync, so it names
 * a rule exactly when the database does not keep it. It gives counts, never a
 * value: who may install a package may still not be allowed to read the records.
 */

import { resolveStackCollection, type PluginContext } from '@objectstack/core';
import { uniqueRulesNotInForce } from '@objectstack/metadata-protocol';
import { extensionTarget } from './marketplace-install-declared-renames.js';

/** The rule id of the warning. */
export const UNIQUE_RULE_NOT_IN_FORCE = 'unique-rule-not-in-force';

/** One unique rule the install left off: an element of the install answer's `advisories`. */
export interface InstallUniqueRuleAdvisory {
    rule: typeof UNIQUE_RULE_NOT_IN_FORCE;
    severity: 'warning';
    where: string;
    path: string;
    message: string;
    hint: string;
}

/** What the installed files declare for one object: the object itself, or an extension of it. */
export interface InstalledDeclaration {
    object: string;
    declaration: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The declarations of a package body: its objects, and its extensions under the object each extends. */
export function bodyDeclarations(body: unknown): InstalledDeclaration[] {
    const named = (collection: 'objects' | 'objectExtensions', nameOf: (entry: Record<string, unknown>) => unknown) =>
        resolveStackCollection(body, collection).flatMap((entry) => {
            const object = isRecord(entry) ? nameOf(entry) : undefined;
            return typeof object === 'string' && object !== '' ? [{ object, declaration: entry }] : [];
        });
    return [...named('objects', (object) => object.name), ...named('objectExtensions', extensionTarget)];
}

/** The declarations among the items of a customization package: an extension's item is named after its object. */
export function itemDeclarations(items: ReadonlyArray<{ type: string; name: string; item: unknown }>): InstalledDeclaration[] {
    return items.filter(({ type }) => type === 'object' || type === 'object_extension')
        .map(({ name, item }) => ({ object: name, declaration: item }));
}

/** The declarations of the items an unmanaged install copied, as they are served under their new names. */
export function copiedDeclarations(ctx: PluginContext, copied: ReadonlyArray<{ type: string; name: string }>): InstalledDeclaration[] {
    const registry = (engineOf(ctx) as { registry?: { getObject?(name: string): unknown } } | undefined)?.registry;
    return copied.filter(({ type }) => type === 'object')
        .map(({ name }) => ({ object: name, declaration: registry?.getObject?.(name) }));
}

function engineOf(ctx: PluginContext): unknown {
    try { return ctx.getService('objectql'); } catch { return undefined; }
}

/**
 * One warning per unique rule of `declarations` the database does not keep,
 * each also in the server log; `[]` when there is none. Never fails the
 * install: a reading that fails is said in the log.
 */
export async function uniqueRuleAdvisories(
    ctx: PluginContext,
    manifestId: string,
    declarations: readonly InstalledDeclaration[],
): Promise<InstallUniqueRuleAdvisory[]> {
    const engine = engineOf(ctx);
    const out: InstallUniqueRuleAdvisory[] = [];
    for (const { object, declaration } of declarations) {
        try {
            for (const { field, message } of await uniqueRulesNotInForce(engine, object, declaration)) {
                out.push({
                    rule: UNIQUE_RULE_NOT_IN_FORCE,
                    severity: 'warning',
                    where: field !== undefined ? `object "${object}" · field "${field}"` : `object "${object}"`,
                    path: field !== undefined ? `objects.${object}.fields.${field}` : `objects.${object}.indexes`,
                    message,
                    hint: 'Correct or delete the repeated records, then run "os migrate apply" on the environment\'s own database: it '
                        + 'builds the unique index. Until then "os migrate plan" lists the rule as blocked, and duplicates are accepted.',
                });
            }
        } catch (err: any) {
            ctx.logger?.warn?.(
                `[MarketplaceInstallLocal] installed ${manifestId}: whether the unique rules of '${object}' are in force could not `
                + `be read: ${err?.message ?? err}`,
            );
        }
    }
    for (const { message } of out) ctx.logger?.warn?.(`[MarketplaceInstallLocal] installed ${manifestId}: ${message}`);
    return out;
}
