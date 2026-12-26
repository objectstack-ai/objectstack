// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The publish of a package whose published definitions are the project's own
 * files (`package-source-files.ts`), shared by the doors that make a definition
 * live: the package publish, the per-item publish, a save made straight to
 * active, and the delete of a published item.
 *
 * Each door keeps its own gates, audit row and receipt. What they share is the
 * order here, and that order is the rule: every draft is judged by the same
 * promotion gates a stored publish runs, with nothing written
 * (`promoteDraftForPublish` with `judgeOnly`); then the host writes the files
 * and serves them, or refuses with every file as it was; and only then are the
 * drafts removed. No active row is written on any path, so the files are the
 * only copy of what is published.
 */

import { ConflictError, hashSpec } from '@objectstack/metadata-core';
import { pluralToSingular } from '@objectstack/spec/shared';
import { judgeBatchObjectRegistrations, isBatchObjectType, type BatchObjectRow } from './batch-object-registration.js';
import type { PackageSourceFiles, PackageSourceItem, PackageSourceItemRef } from './package-source-files.js';
import { createsPackagesAsFiles, PACKAGE_SOURCE_TYPES, PackageSourceRefusal, packageSourceFilesOf } from './package-source-files.js';
import { memberOption } from './protocol-bundle-members.js';
import type { ProtocolHost } from './protocol-host.js';
import { captureStoredExpressionChange, type StoredExpressionFillCapture } from './protocol-stored-expression-fill.js';
import type { RuntimeAuthoringIssue } from './runtime-authoring-gate.js';

/** The drafts of one publish, as `listDrafts` lists them. */
export interface PackageFileDraft {
    type: string;
    name: string;
    member?: string;
    packageId?: string | null;
}

/** One item the publish made live, in the terms the doors' receipts use. */
export interface PublishedToFile<D extends PackageFileDraft> {
    d: D;
    singularType: string;
    packageId: string;
    body: unknown;
    /** The hash of the body, the same stamp a stored publish answers with. */
    version: string;
    advisories: RuntimeAuthoringIssue[];
    /** The object's stored computed fields as served before the publish: what the door's fill diffs against. */
    storedExpressions?: StoredExpressionFillCapture;
}

type PublishHost = Pick<ProtocolHost,
    'classifyObjectContribution' | 'engine' | 'getOverlayRepo' | 'promoteDraftForPublish' | 'readMetaItem'>
    & Parameters<typeof judgeBatchObjectRegistrations>[0];

type PromotionRequest = Parameters<ProtocolHost['promoteDraftForPublish']>[0];

function refuseUnsupportedType(files: PackageSourceFiles, packageId: string, item: PackageSourceItemRef): void {
    if (PACKAGE_SOURCE_TYPES.includes(item.type)) return;
    throw new PackageSourceRefusal(
        'unsupported-type',
        `Cannot publish ${item.type}/${item.name}: package '${packageId}' keeps its definitions as files in `
            + `${files.directoryOf(packageId)}, and only objects, list views and apps can be written there. `
            + 'Nothing was published and the draft is kept.',
        item,
    );
}

/** What the package serves for the item now, `undefined` for one it does not define yet. */
async function servedBody(
    host: Pick<ProtocolHost, 'readMetaItem'>,
    files: PackageSourceFiles,
    packageId: string,
    item: PackageSourceItemRef,
): Promise<unknown> {
    if (!files.hasItem(packageId, item)) return undefined;
    const read = await host.readMetaItem({ type: item.type, name: item.name, packageId });
    return (read as { item?: unknown } | undefined)?.item;
}

/**
 * Publish `drafts` into the files of `packageId`, all or none. A refusal
 * carries the draft it is about as `causal`; the caller words its answer.
 */
export async function publishDraftsToPackageFiles<D extends PackageFileDraft>(
    host: PublishHost,
    files: PackageSourceFiles,
    packageId: string,
    drafts: readonly D[],
    requestOf: (draft: D) => PromotionRequest,
    causal: (error: unknown, draft: D) => Error,
): Promise<Array<PublishedToFile<D>>> {
    const repo = host.getOverlayRepo();
    const landed: Array<PublishedToFile<D>> = [];
    const items: PackageSourceItem[] = [];
    const heads: Array<string | null> = [];
    const objects: BatchObjectRow[] = [];
    const objectDrafts: D[] = [];
    for (const d of drafts) {
        try {
            const request = requestOf(d);
            refuseUnsupportedType(files, packageId, { type: request.type, name: d.name });
            // The head first: a draft saved again while the files are written
            // is another draft, and the removal below leaves it pending.
            const head = await repo.get(
                { type: request.type, name: d.name, org: 'env' } as Parameters<typeof repo.get>[0],
                { state: 'draft', packageId, ...memberOption(d.member) },
            );
            const { singularType, advisories, judged } = await host.promoteDraftForPublish({ ...request, judgeOnly: true });
            if (!judged) throw new Error(`Publishing the draft of ${request.type}/${d.name} judged no body`);
            heads.push(head?.hash ?? null);
            items.push({
                type: singularType, name: d.name, body: judged.body, fromDraft: true,
                served: await servedBody(host, files, packageId, { type: singularType, name: d.name }),
            });
            landed.push({
                d, singularType, packageId, body: judged.body, advisories,
                version: hashSpec(judged.body, singularType),
            });
            if (isBatchObjectType(singularType)) {
                objects.push({ type: singularType, name: d.name, body: judged.body, packageId });
                objectDrafts.push(d);
            }
        } catch (error: unknown) {
            throw causal(error, d);
        }
    }
    const [refusedPair] = judgeBatchObjectRegistrations(host, objects).refused;
    if (refusedPair) throw causal(refusedPair[1], objectDrafts[refusedPair[0]]!);
    if (items.length === 0) return landed;
    for (const l of landed) l.storedExpressions = captureStoredExpressionChange(host.engine, l.singularType, l.d.name);
    try {
        await files.publish({ packageId, items, removed: [] });
    } catch (error: unknown) {
        const about = error instanceof PackageSourceRefusal ? error.item : undefined;
        const at = about ? landed.findIndex((l) => l.singularType === about.type && l.d.name === about.name) : -1;
        // A refusal about no one draft (the build's, over the whole package) is
        // answered on the first of them, which is where the reader starts.
        throw causal(error, drafts[at >= 0 ? at : 0]!);
    }
    for (const [i, l] of landed.entries()) {
        const parentVersion = heads[i];
        if (parentVersion == null) continue;
        try {
            await repo.delete(
                { type: l.singularType, name: l.d.name, org: 'env' } as Parameters<typeof repo.delete>[0],
                {
                    state: 'draft', packageId, parentVersion, actor: null,
                    source: 'protocol.publishPackageDrafts', intent: 'runtime-only', ...memberOption(l.d.member),
                },
            );
        } catch (error: unknown) {
            // Saved again since it was judged: that draft is not published, so it stays.
            if (error instanceof ConflictError) continue;
            // The definition is live in its file; a draft left over the same
            // body only shows as pending, and publishing it again changes nothing.
            console.error(`[Protocol] ${l.singularType}/${l.d.name} is published to its file, but its draft could not be removed`, error);
        }
    }
    return landed;
}

/**
 * The package a per-item publish writes to files, or `undefined` when it is a
 * stored publish. A publish naming no package is asked for the package its
 * draft goes live in; a refusal of that question is left to the promotion,
 * which raises it again under the door's own audit.
 */
export async function packageFileOfPublish(
    host: Pick<ProtocolHost, 'engine' | 'promoteDraftForPublish'>,
    request: PromotionRequest,
): Promise<string | undefined> {
    if (!createsPackagesAsFiles(host.engine)) return undefined;
    const packageId = request.packageId
        ?? await host.promoteDraftForPublish({ ...request, judgeOnly: true }).then((r) => r.judged?.packageId, () => undefined);
    return packageSourceFilesOf(host.engine, packageId) ? packageId! : undefined;
}

/**
 * {@link publishDraftsToPackageFiles} for one draft, answered as a promotion
 * answers. A pin on the published version can only name a stored row, and this
 * item has none: `null` ("no row") holds, a version does not.
 */
export async function publishItemToPackageFile(host: PublishHost, packageId: string, request: PromotionRequest) {
    if (typeof request.parentVersion === 'string') {
        throw Object.assign(new Error(
            `${request.type}/${request.name} has been modified since you loaded it: its published definition is the file in `
                + `${packageSourceFilesOf(host.engine, packageId)!.directoryOf(packageId)}, which has no stored version. Reload it and publish again.`,
        ), { code: 'METADATA_CONFLICT', status: 409 });
    }
    const draft = { type: pluralToSingular(request.type), name: request.name, packageId, ...memberOption(request.member) };
    const [landed] = await publishDraftsToPackageFiles(
        host, packageSourceFilesOf(host.engine, packageId)!, packageId, [draft],
        () => ({ ...request, packageId }),
        (error) => (error instanceof Error ? error : new Error(String(error))),
    );
    return {
        singularType: landed!.singularType,
        advisories: landed!.advisories,
        result: { version: landed!.version, seq: 0, item: { body: landed!.body }, packageId },
        storedExpressions: landed!.storedExpressions,
    };
}

/**
 * What is left of a publish's side effects once the files are served: the
 * reload registered the definitions and announced them, so only the object's
 * table is asked again, for the sentence a refused sync answers with.
 */
export async function packageFileSideEffects(
    host: Pick<ProtocolHost, 'ensureObjectStorage'>,
    singularType: string,
    name: string,
): Promise<{ storageRefused?: RuntimeAuthoringIssue }> {
    const storageRefused = await host.ensureObjectStorage(singularType, name);
    return storageRefused ? { storageRefused } : {};
}

/** Make one body live in its file without a draft: a save made straight to active. */
export async function saveItemToPackageFiles(
    host: Pick<ProtocolHost, 'readMetaItem'>,
    files: PackageSourceFiles,
    packageId: string,
    item: PackageSourceItemRef & { body: unknown },
): Promise<string> {
    refuseUnsupportedType(files, packageId, item);
    await files.publish({
        packageId, removed: [],
        items: [{ type: item.type, name: item.name, body: item.body, fromDraft: false, served: await servedBody(host, files, packageId, item) }],
    });
    return hashSpec(item.body, item.type);
}

/**
 * The files that define an item, with the package they belong to, for a write
 * that names the item. One naming no package means the package that serves it,
 * as a stored item's row binds such a write: only where no other package ships
 * the name, or it would be a guess.
 */
export function packageFilesOfItem(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    item: PackageSourceItemRef,
    packageId: string | null | undefined,
): { files: PackageSourceFiles; packageId: string } | undefined {
    if (!createsPackagesAsFiles(host.engine)) return undefined;
    const holders = packageId != null
        ? [packageId]
        : [...new Set(host.shippedArtifactsOf(item.type, item.name).map((shipped) => (shipped as { _packageId?: string })._packageId))];
    const [holder] = holders;
    if (holders.length !== 1 || holder === undefined) return undefined;
    const files = packageSourceFilesOf(host.engine, holder);
    return files?.hasItem(holder, item) ? { files, packageId: holder } : undefined;
}
