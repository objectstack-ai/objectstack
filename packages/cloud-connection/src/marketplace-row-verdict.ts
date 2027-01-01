// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * This server's verdict on each row of the catalog list
 * (`GET /api/v1/marketplace/packages`): whether the install door would refuse
 * the row's latest version for the protocol range it declares.
 *
 * The answer is `latest_version.protocol_check`:
 *
 *   { "compatible": true }
 *   { "compatible": false, "code": "OS_PROTOCOL_INCOMPATIBLE" }
 *   { "compatible": false, "code": "OS_PLATFORM_INCOMPATIBLE",
 *     "platformVersion": "19.1.0", "requiredRange": ">=19.2.0", "minimumVersion": "19.2.0" }
 *
 * - The judge is the install door's own ({@link checkProtocolCompat},
 *   ADR-0087 D1), over the range the row carries (`latest_version.engines`).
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

/** `latest_version.protocol_check` on a catalog row. */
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

/** Put the verdict on one row, in place. Answers whether the row changed. */
function markRow(row: unknown): boolean {
    if (!isRecord(row) || !isRecord(row.latest_version)) return false;
    const version = row.latest_version;
    const check = protocolCheckOf(version.engines);
    if (check) {
        version.protocol_check = check;
        return true;
    }
    if (!('protocol_check' in version)) return false;
    delete version.protocol_check;
    return true;
}

/** The list body with the verdict on its rows, or `null` when there is nothing to change in it. */
function markListBody(bytes: ArrayBuffer): string | null {
    try {
        const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        const items = isRecord(body) && isRecord(body.data) ? body.data.items : undefined;
        if (!Array.isArray(items)) return null;
        // Every row, so no `some`: it would stop at the first one marked.
        const changed = items.filter(markRow).length > 0;
        return changed ? JSON.stringify(body) : null;
    } catch {
        return null; // Not a JSON list: served as it came.
    }
}

/**
 * The answer to a catalog list request, with this server's verdict on its
 * rows. `answer` is the answer to a GET, body included, whichever way it was
 * served; `method` is the one the caller sent, and a HEAD gets the same
 * headers as the GET.
 *
 * A body with nothing to mark is served byte for byte. A marked one is no
 * longer the source's body, so the source's validators (`etag`,
 * `last-modified`) are left out: a downstream cache holding them could be told
 * its old verdict is still current. The caller's own conditional headers are
 * not read on this route, so a list is always answered whole.
 */
export async function withRowVerdicts(answer: Response, method: string): Promise<Response> {
    const headers = new Headers(answer.headers);
    const source = answer.body === null ? null : await answer.arrayBuffer();
    const marked = source !== null && answer.status === 200 ? markListBody(source) : null;
    if (marked !== null) {
        headers.delete('etag');
        headers.delete('last-modified');
    }
    return new Response(method === 'HEAD' ? null : marked ?? source, { status: answer.status, headers });
}
