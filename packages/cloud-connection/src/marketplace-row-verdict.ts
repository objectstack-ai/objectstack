// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * This server's verdict on the versions a catalog answer names: each row of
 * the list (`GET /api/v1/marketplace/packages`), and the one package
 * (`GET /api/v1/marketplace/packages/:id`), whose `versions` are judged too.
 * It says whether the install door would refuse the version for the protocol
 * range it declares.
 *
 * The answer is `protocol_check` on the version:
 *
 *   { "compatible": true }
 *   { "compatible": false, "code": "OS_PROTOCOL_INCOMPATIBLE" }
 *   { "compatible": false, "code": "OS_PLATFORM_INCOMPATIBLE",
 *     "platformVersion": "19.2.0", "requiredRange": ">=19.3.0", "minimumVersion": "19.3.0" }
 *
 * - The judge is the install door's own ({@link checkProtocolCompat},
 *   ADR-0087 D1), over the range the version itself carries (`engines`).
 *   ⛔ No second rule here, and no manifest fetched to find a range.
 * - `engines.platform` is judged after it, by the door's own check
 *   ({@link checkPlatformRelease}), with the versions the Console names.
 *   `minimumVersion` is absent when no newer release would do. The row carries
 *   the app's own range only: one that an inner package alone declares is found
 *   by the door's dry run, not here.
 * - Absent when the door would not judge the version either: no range, or one
 *   the judge cannot read. Absent is "not judged", never "fits".
 * - Of the range alone. A version the door refuses for its CONTENT reads
 *   `compatible: true` here; the door's dry run is what finds that.
 * - Made for each answer and never stored with the catalog body, so a cached
 *   catalog gives the new verdict once the server is upgraded. An upstream's
 *   value is another server's, and is dropped.
 */

import {
    checkPlatformRelease,
    checkProtocolCompat,
    PlatformIncompatibleError,
    platformUnmetOf,
    type PlatformIncompatibleAnswer,
    type ProtocolHandshakeManifest,
    type ProtocolIncompatibleDiagnostic,
} from '@objectstack/metadata-core';

/** `protocol_check` on a version of a catalog answer. */
export type CatalogRowProtocolCheck =
    | { compatible: true }
    | { compatible: false; code: ProtocolIncompatibleDiagnostic['code'] }
    | {
        compatible: false;
        code: PlatformIncompatibleAnswer['code'];
        platformVersion: string;
        requiredRange: string;
        minimumVersion?: string;
    };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function protocolCheckOf(engines: unknown): CatalogRowProtocolCheck | undefined {
    if (!isRecord(engines)) return undefined;
    try {
        const compat = checkProtocolCompat({ engines: engines as ProtocolHandshakeManifest['engines'] });
        if (compat.status === 'incompatible') return { compatible: false, code: compat.diagnostic.code };
        const unmet = platformUnmetOf(checkPlatformRelease({ engines }));
        if (unmet) {
            const { platformVersion, minimumVersion } = unmet;
            return {
                compatible: false,
                code: new PlatformIncompatibleError(unmet).code,
                platformVersion,
                requiredRange: unmet.unmet[0]!.requiredRange,
                ...(minimumVersion !== undefined ? { minimumVersion } : {}),
            };
        }
        if (compat.status === 'ok') return { compatible: true };
    } catch {
        // A range that is no string: the row is served without a verdict.
    }
    return undefined;
}

/** Put the verdict on one version, in place. Answers whether it changed. */
function markVersion(version: unknown): boolean {
    if (!isRecord(version)) return false;
    const check = protocolCheckOf(version.engines);
    if (check) {
        version.protocol_check = check;
        return true;
    }
    if (!('protocol_check' in version)) return false;
    delete version.protocol_check;
    return true;
}

/** The versions a catalog answer names, or none when it is neither a list nor one package. */
function versionsOf(data: unknown): unknown[] {
    if (!isRecord(data)) return [];
    const latestOf = (row: unknown) => (isRecord(row) ? row.latest_version : undefined);
    if (Array.isArray(data.items)) return data.items.map(latestOf);
    return [latestOf(data.package), ...(Array.isArray(data.versions) ? data.versions : [])];
}

/** The body with the verdict on its versions, or `null` when there is nothing to change in it. */
function markBody(bytes: ArrayBuffer): string | null {
    try {
        const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        // Every version, so no `some`: it would stop at the first one marked.
        const changed = versionsOf(isRecord(body) ? body.data : undefined).filter(markVersion).length > 0;
        return changed ? JSON.stringify(body) : null;
    } catch {
        return null; // Not JSON: served as it came.
    }
}

/**
 * The answer to a request for the catalog list or for one package, with this
 * server's verdict on its versions. `answer` is the answer to a GET, body included, whichever way it was
 * served; `method` is the one the caller sent, and a HEAD gets the same
 * headers as the GET.
 *
 * A body with nothing to mark is served byte for byte. A marked one is no
 * longer the source's body, so the source's validators (`etag`,
 * `last-modified`) are left out: a downstream cache holding them could be told
 * its old verdict is still current. The caller's own conditional headers are
 * not read on these routes, so they are always answered whole.
 */
export async function withVersionVerdicts(answer: Response, method: string): Promise<Response> {
    const headers = new Headers(answer.headers);
    const source = answer.body === null ? null : await answer.arrayBuffer();
    const marked = source !== null && answer.status === 200 ? markBody(source) : null;
    if (marked !== null) {
        headers.delete('etag');
        headers.delete('last-modified');
    }
    return new Response(method === 'HEAD' ? null : marked ?? source, { status: answer.status, headers });
}
