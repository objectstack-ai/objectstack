// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0146 D10 — the whole arrangement of an extended object is the paired
 * `.custom` package's to declare, judged.
 *
 * Maintainer, verbatim: 「软件包字段、子表自定义分三种，原始软件包，继承软件包和环境管理员覆盖，
 * 继承软件包 我记得已经有一套标准，只能申明插入位置，原始软件包、环境管理员 应该可以申明完整的配置」.
 * An object extension carries the keys for it, `fieldGroups`,
 * `relatedLists` and [objectstack#36366] `actionLayout`
 * (`CUSTOM_ARRANGEMENT_KEYS`, `@objectstack/spec/data`), in the shape an
 * object declares them in. Which package an extension belongs to is
 * not in its body, so the schema cannot say who wrote them; this module is
 * the ONE judge and every door calls it, as the `__c` reservation's doors
 * call theirs (`protocol-extension-field-suffix.ts`):
 *
 *   - the save, the restore and the draft promotion of an `object_extension`
 *     item (`objectExtensionItemRefusal`, `protocol-object-extension-item.ts`),
 *     as the package's one `objectExtensions` entry;
 *   - `os validate` and `os build` (`@objectstack/cli`) and the marketplace
 *     install (`@objectstack/cloud-connection`), for a whole package body.
 *
 * ## The rule
 *
 * In a package that is NOT a base's paired `.custom`
 * ({@link isCustomizationPackage}, the `__c` judge's predicate), every
 * arrangement key an `objectExtensions` entry writes is refused, with the
 * prescription to place what the package brings with `place` (an action it
 * brings, by the action's own `locations` and `order`). A body bound to no
 * package is not judged: the rule is about packages, as the `__c`
 * reservation is.
 *
 * In a `.custom` package the writer is judged by ROLE where the door can read
 * the installed packages ({@link ExtensionArrangementSubject.pairsOf}): a
 * `.custom` package that is not one of the extended object's pairs (`pairsOf`
 * of its owner, `@objectstack/metadata-core`, the lookup the registry fold
 * reads) is refused too, the refusal naming the object's pair in its first
 * sentence. The maintainer's ruling on that, verbatim: 「保存和安装都拒绝」 —
 * the save, restore and draft promotion (and so the package duplicate) and
 * the marketplace install ask it. A door that cannot read the installed
 * packages (`os validate` / `os build`) passes no lookup and keeps the suffix
 * rule alone, and a target whose owner the door does not know is not judged
 * by role.
 *
 * The registry fold applies only the object's pair's keys
 * (`applyCustomArrangement`, `@objectstack/objectql`), so a body that reaches
 * the registry past every door (a manifest loaded unparsed, a code-defined
 * stack booted without `os validate`, a stack that names no package id) is
 * skipped there and named in the boot log; boot never refuses, and nothing
 * here depends on that.
 *
 * [ADR-0168 D3] The access keys (`CUSTOM_ACCESS_KEYS`: `sharingModel`, the
 * object's default visibility as the customer sets it) are judged by the same
 * rule at the same doors: only the object's pair writes them. The fold applies
 * only the pair's value (`applyCustomSharingModel`, `@objectstack/objectql`).
 *
 * Pure: no I/O, no throw from {@link judgeExtensionArrangement}. Each door
 * keeps its own envelope; the active doors' is
 * {@link extensionArrangementRefusalError}'s `VALIDATION_ERROR` / 400. No code
 * is minted.
 */

import { extensionAccessKeys, extensionArrangementKeys, type CustomAccessKey, type CustomArrangementKey } from '@objectstack/spec/data';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import type { MetadataIssueEntry } from './protocol.js';

/** One refused arrangement key, located. */
export interface ExtensionArrangementRefusal {
    /** Where the key sits in the judged body, e.g. `objectExtensions[0].fieldGroups`. */
    path: string;
    /** The extension's `extend` target. */
    object: string;
    /** The key as written: an arrangement key, or [ADR-0168 D3] an access key. */
    key: CustomArrangementKey | CustomAccessKey;
    /** The package the body is written into. */
    packageId: string;
    /** The door's sentence: what is wrong, then the prescription. */
    message: string;
}

/** What a door hands the judge: the package written into and its extensions. */
export interface ExtensionArrangementSubject {
    /** The package the body is written into. Not a non-empty string ⇒ not judged. */
    packageId: string | null | undefined;
    /** The package's `objectExtensions` entries. */
    objectExtensions?: unknown;
    /** Prefix of every reported path, e.g. `packages[1].manifest.`. */
    at?: string;
    /**
     * The pairs of an extended object (`pairsOf` of its owner over the
     * installed manifests the door reads: the App's pair first, then a
     * per-package pair an earlier version created, while one is installed),
     * or `undefined` when the door does not know the object's owner (that
     * target is not judged by role). Absent ⇒ the door cannot read the
     * installed packages, and a `.custom` package is admitted by its suffix.
     */
    pairsOf?: (object: string) => readonly string[] | undefined;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the package writes instead, per key: `place` for fields and lists, the action's own placement for actions. */
const PRESCRIPTION: Readonly<Record<CustomArrangementKey | CustomAccessKey, string>> = Object.freeze({
    fieldGroups: "place what this package brings with `place`, e.g. `place: [{ field: 'tax_id', group: 'basic', after: 'industry' }]`",
    relatedLists: "place what this package brings with `place`, e.g. `place: [{ list: 'contract', after: 'opportunity' }]`",
    actionLayout: "place an action this package brings by the action's own `locations` and `order`, e.g. "
        + "`{ name: 'send_quote', objectName: 'crm_lead', locations: ['record_page'], component: 'action:menu', order: 50 }`",
    // [ADR-0168 D3] The app's own default visibility is the object's `sharingModel`, in the package that defines it.
    sharingModel: "leave the object's default visibility to the package that defines the object (its own `sharingModel`) "
        + 'and to the administrator, who adjusts it in Setup',
});

/** What the key declares, with the record that rules who writes it. */
const WHAT: Readonly<Record<CustomArrangementKey | CustomAccessKey, string>> = Object.freeze({
    fieldGroups: "an object's whole arrangement (ADR-0146 D10)",
    relatedLists: "an object's whole arrangement (ADR-0146 D10)",
    actionLayout: "an object's whole arrangement (ADR-0146 D10)",
    sharingModel: "an installed object's default visibility (ADR-0168 D3)",
});

/** {@link WHAT} after "only it declares the object's". */
const WHAT_AFTER_OBJECTS: Readonly<Record<CustomArrangementKey | CustomAccessKey, string>> = Object.freeze({
    fieldGroups: 'whole arrangement (ADR-0146 D10)',
    relatedLists: 'whole arrangement (ADR-0146 D10)',
    actionLayout: 'whole arrangement (ADR-0146 D10)',
    sharingModel: 'default visibility (ADR-0168 D3)',
});

/** The sentence. Prescription inside the first 500 characters: a 4xx message crosses the REST boundary capped there. */
function arrangementOutsidePairMessage(key: CustomArrangementKey | CustomAccessKey, object: string, packageId: string): string {
    return `\`${key}\` in the extension of object '${object}' in package '${packageId}': only the object extension of a `
        + `base's paired \`.custom\` package declares ${WHAT[key]}. Remove the key and `
        + `${PRESCRIPTION[key]}.`;
}

/**
 * The sentence for a `.custom` package that is not the object's pair: the pair
 * named first, then the prescription. Inside the first 500 characters, as
 * above.
 */
function arrangementNotThePairMessage(key: CustomArrangementKey | CustomAccessKey, object: string, packageId: string, pairs: readonly string[]): string {
    const pair = pairs.length > 0
        ? `the paired \`.custom\` package of object '${object}' is '${pairs[0]}', and only it declares the object's `
        : `object '${object}' has no paired \`.custom\` package, and only a pair declares an object's `;
    return `\`${key}\` in the extension of object '${object}' in package '${packageId}': ${pair}`
        + `${WHAT_AFTER_OBJECTS[key]}. Remove the key and ${PRESCRIPTION[key]}.`;
}

/**
 * Every arrangement key the rule refuses in what `subject` declares, in
 * declaration order. Empty when the subject names no package, writes neither
 * key, or names a `.custom` package that the door admits: by its suffix where
 * the subject carries no {@link ExtensionArrangementSubject.pairsOf}, else on
 * each object whose pairs list it or whose owner is unknown.
 */
export function judgeExtensionArrangement(subject: ExtensionArrangementSubject): ExtensionArrangementRefusal[] {
    const { packageId } = subject;
    if (typeof packageId !== 'string' || packageId === '') return [];
    if (!Array.isArray(subject.objectExtensions)) return [];
    const custom = isCustomizationPackage(packageId);
    if (custom && subject.pairsOf === undefined) return [];
    const at = subject.at ?? '';
    const refusals: ExtensionArrangementRefusal[] = [];
    subject.objectExtensions.forEach((ext, i) => {
        if (!isRecord(ext)) return;
        const object = typeof ext.extend === 'string' ? ext.extend : '';
        let pairs: readonly string[] | undefined;
        if (custom) {
            pairs = object === '' ? undefined : subject.pairsOf!(object);
            if (pairs === undefined || pairs.includes(packageId)) return;
        }
        for (const key of [...extensionArrangementKeys(ext), ...extensionAccessKeys(ext)]) {
            refusals.push({
                path: `${at}objectExtensions[${i}].${key}`,
                object, key, packageId,
                message: pairs === undefined
                    ? arrangementOutsidePairMessage(key, object, packageId)
                    : arrangementNotThePairMessage(key, object, packageId, pairs),
            });
        }
    });
    return refusals;
}

/**
 * The active doors' envelope around a non-empty refusal list: `VALIDATION_ERROR`
 * / 400, the message the first refusal's sentence (and how many more), and
 * `issues[]` locating every key, the shape the Studio designer keys on.
 */
export function extensionArrangementRefusalError(
    refusals: readonly ExtensionArrangementRefusal[],
): Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] } {
    const [first] = refusals;
    const more = refusals.length - 1;
    const err = new Error(
        `${first!.message}${more > 0 ? ` (${more} more key${more === 1 ? '' : 's'} in \`issues\`.)` : ''}`,
    ) as Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    err.issues = refusals.map((r) => ({ path: r.path, message: r.message, code: 'custom' }));
    return err;
}
