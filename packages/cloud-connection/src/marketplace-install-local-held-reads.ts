// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48213] The bodies of an installed package that hold records (`lockRows`)
 * which the database here refuses to hold, said where the package is installed
 * and at each start. An app written on PostgreSQL or SQLite installs on any
 * database; without this its button answers 501 at the first press.
 *
 * Which bodies, and the words, are `@objectstack/lint`'s, the same the publish
 * door uses. Nothing is refused over this.
 */

import type { PluginContext } from '@objectstack/core';
import { heldReadFindings, heldReadSupportIn, holdingBodies } from '@objectstack/lint/runtime';

/** The advisory shape of `advisories`. `message` names the package and the body: the CLI and the log print no `where`. */
export interface HeldReadAdvisory {
    rule: string;
    severity: 'warning';
    where: string;
    path: string;
    message: string;
    hint: string;
    packageId: string;
}

/** One warning for each body of `body` (one package body, flat) whose held read will be refused here. */
export function heldReadAdvisories(ctx: PluginContext, packageId: string, body: Record<string, any>): HeldReadAdvisory[] {
    const bodies = holdingBodies(body);
    if (bodies.length === 0) return [];
    const support = heldReadSupportIn(ctx.getService('objectql'), Array.isArray(body.objects) ? body.objects : []);
    return heldReadFindings(bodies, support).map(({ rule, where, path, message, hint }) => ({
        rule,
        severity: 'warning' as const,
        where: `package "${packageId}" · ${where}`,
        path,
        message: `"${packageId}", ${where}: ${message}`,
        hint,
        packageId,
    }));
}
