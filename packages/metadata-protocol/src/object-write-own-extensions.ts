// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33378] An `object` write is judged with its OWN package's extension of
 * the written object folded on, as `os build` judges the package.
 *
 * A package may both own an object and extend it (`examples/app-showcase`
 * ships `showcase_account` beside an `objectExtensions` entry for it). The
 * build reads the package's objects AS SERVED — every `objectExtensions`
 * entry's fields folded onto its target (`objectsAsServed` in
 * `@objectstack/lint`) — so the object's own formula, validation rule or
 * lookup hop may read a field the extension adds. The publish door judged the
 * WRITTEN body instead, which replaces the served object (extension folded
 * on) by name in the snapshot it validates, so the same field read as
 * `unknown field` and the save was refused with a 422 the build never gives.
 *
 * The fold here is the door's half of that parity, and it is JUDGING only:
 * the persisted body is the body as written, never the folded one.
 *
 * What is folded, and why exactly that:
 *
 * - The written package's PUBLISHED extension of the written object, as the
 *   registry holds it (the `extend` contribution of that package), read by
 *   the impure caller ({@link ownPackageExtensionFieldsOf}). A disabled
 *   package's is not served, so it lends nothing.
 * - The same batch's pending `object_extension` draft of the written object
 *   (`publishPackageDrafts`' pending set is the written package's own). A
 *   package holds one extension per target, so the draft REPLACES the
 *   published entry: the batch publishes it in that entry's place.
 * - ⛔ No other package's extension. The build of the written package cannot
 *   see a dependent package's extension of its object, so a formula reading
 *   one is refused at both; folding it here would make the door accept what
 *   the build refuses.
 *
 * Additive, and the written body wins a name clash: a field the body declares
 * keeps the body's definition, so every finding located on the body's own
 * fields is the one it was before. An extension field the body does not
 * declare is only made resolvable. On an update the stored self is the object
 * as served (the extension already folded on), so a finding on an extension
 * field sits in both passes and cancels: the object write is not charged with
 * its extension's own defects, which that extension's write answers for.
 */

const isRec = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * [#33378] The fields `writtenPackage`'s published extension of `objectName`
 * adds, as the registry holds them: the `fields` of that package's `extend`
 * contribution (`getObjectContributors`). `undefined` when the package
 * extends the object nowhere, is disabled, or the registry cannot answer (a
 * metadata-only host, a test double): the write is then judged as written,
 * as before. The sibling read of the OTHER packages' entries, for an
 * `object_extension` write, is `otherPackagesExtensionsOf`.
 */
export function ownPackageExtensionFieldsOf(
    registry: unknown,
    objectName: string,
    writtenPackage: string | null | undefined,
): Record<string, unknown> | undefined {
    if (typeof writtenPackage !== 'string' || writtenPackage === '') return undefined;
    const reg = registry as {
        getObjectContributors?: (fqn: string) => readonly unknown[];
        isPackageDisabled?: (packageId?: string) => boolean;
    } | null | undefined;
    if (typeof reg?.getObjectContributors !== 'function') return undefined;
    try {
        if (typeof reg.isPackageDisabled === 'function' && reg.isPackageDisabled(writtenPackage) === true) return undefined;
        let fields: Record<string, unknown> | undefined;
        for (const contributor of reg.getObjectContributors(objectName)) {
            if (!isRec(contributor)) continue;
            if (contributor.ownership !== 'extend' || contributor.packageId !== writtenPackage) continue;
            const definition = isRec(contributor.definition) ? contributor.definition : {};
            if (isRec(definition.fields)) fields = { ...fields, ...definition.fields };
        }
        return fields;
    } catch {
        return undefined;
    }
}

/**
 * [#33378] The body an `object` write is JUDGED as: the written body with the
 * fields its own package's extension of it adds folded on, the body's own
 * fields winning a name clash. `pendingExtensions` (the batch's own
 * `object_extension` drafts) replaces `published` when it holds an entry
 * extending `name`. Every other write type, a body that is not an object, or
 * one with nothing to fold is returned as it is (the same reference). Pure.
 */
export function objectBodyAsJudged(
    type: string,
    name: string,
    body: unknown,
    published: Readonly<Record<string, unknown>> | undefined,
    pendingExtensions: readonly unknown[] | undefined,
): unknown {
    if (type !== 'object' || !isRec(body)) return body;
    if (body.fields !== undefined && !isRec(body.fields)) return body;
    let added: Record<string, unknown> | undefined = published !== undefined ? { ...published } : undefined;
    for (const ext of pendingExtensions ?? []) {
        if (!isRec(ext) || ext.extend !== name) continue;
        added = isRec(ext.fields) ? { ...ext.fields } : undefined;
    }
    if (added === undefined) return body;
    const own = isRec(body.fields) ? body.fields : {};
    const folded: Record<string, unknown> = { ...own };
    let changed = false;
    for (const [field, def] of Object.entries(added)) {
        if (Object.prototype.hasOwnProperty.call(own, field)) continue;
        folded[field] = def;
        changed = true;
    }
    return changed ? { ...body, fields: folded } : body;
}
