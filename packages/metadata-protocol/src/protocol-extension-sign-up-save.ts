// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44447, ADR-0146 D3, "The interface stage"] The sign-up judge
 * (`judgeExtensionSignUp`) as the save, publish and restore doors ask it of one
 * `object_extension` item.
 *
 * The doors ask it of every package's item: the judge decides by the object, and
 * reads nothing about the package. The checks of the insert path are
 * `@objectstack/objectql`'s, reached through the registry the doors already
 * hold (`newRowRefusal`), because that package depends on this one. A registry
 * without the member leaves both unasked: the settings that need no check,
 * such as `required` with no default, are judged all the same.
 *
 * A finding's path starts at the item, as every other step of the item's gate
 * reports it.
 */

import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import {
    judgeExtensionSignUp,
    type ExtensionSignUpFinding,
    type ExtensionSignUpVerdict,
} from './protocol-extension-sign-up-refusal.js';
import type { ObjectExtensionRegistry } from './protocol-object-extension-item.js';
import type { MetadataIssueEntry } from './protocol.js';

/** The rule a save's warning is filed under in the answer's `advisories`. */
export const EXTENSION_SIGN_UP_MAY_STOP = 'extension-sign-up-may-stop';

const ENTRY = 'objectExtensions[0].';

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** The judge's verdict on one item written into `packageId`, its paths starting at the item. */
export function extensionItemSignUpVerdict(subject: {
    item: unknown;
    packageId: string;
    registry: ObjectExtensionRegistry | undefined;
}): ExtensionSignUpVerdict {
    const { item, packageId, registry } = subject;
    const manifest = registry?.getPackage?.(packageId)?.manifest;
    const refuse = typeof registry?.newRowRefusal === 'function'
        ? (schema: { fields: Record<string, any>; validations?: unknown[] }, row: Record<string, unknown>): void => {
            const refusal = registry.newRowRefusal!(schema, row);
            if (refusal) throw refusal;
        }
        : undefined;
    const verdict = judgeExtensionSignUp({
        packageId,
        objectExtensions: [item],
        hooks: isRecord(manifest) ? manifest.hooks : undefined,
        ownerOf: (name) => {
            const owner = registry?.getObjectOwner?.(name);
            return owner ? { packageId: owner.packageId, definition: owner.definition } : undefined;
        },
        checkValues: refuse ?? (() => undefined),
        checkRules: refuse,
    });
    const atItem = (finding: ExtensionSignUpFinding): ExtensionSignUpFinding =>
        ({ ...finding, path: finding.path.startsWith(ENTRY) ? finding.path.slice(ENTRY.length) : finding.path });
    return { refusals: verdict.refusals.map(atItem), warnings: verdict.warnings.map(atItem) };
}

/** The item doors' envelope: `VALIDATION_ERROR` / 400, one issue per refused setting. */
export function extensionSignUpRefusalError(
    refusals: readonly ExtensionSignUpFinding[],
): Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] } {
    const more = refusals.length - 1;
    const err = new Error(
        `${refusals[0]!.message}${more > 0 ? ` (${more} more setting${more === 1 ? '' : 's'} in \`issues\`.)` : ''}`,
    ) as Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    err.issues = refusals.map((r) => ({ path: r.path, message: r.message, code: 'custom' }));
    return err;
}

/** What an accepted save says on `advisories` about a setting that may stop some people from signing up. */
export function extensionSignUpNotices(name: string, warnings: readonly ExtensionSignUpFinding[]): RuntimeAuthoringIssue[] {
    return warnings.map((w) => ({
        rule: EXTENSION_SIGN_UP_MAY_STOP,
        severity: 'warning' as const,
        where: `object_extension "${name}"`,
        path: `object_extensions[0].${w.path}`,
        message: w.message,
        hint: 'Sign up a new person after the publish. If that is refused, change the setting or remove it.',
    }));
}
