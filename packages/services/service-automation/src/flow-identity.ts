// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { hashSpec } from '@objectstack/metadata-core';

/**
 * [#39388] The top-level keys a SERVED flow body can carry that its stored
 * body never does: the three derived ADR-0010 provenance stamps. The metadata
 * write door removes exactly these before it persists a body and hashes it
 * (`DERIVED_PROVENANCE_KEYS` / `stripDerivedProvenance` in
 * `@objectstack/metadata-protocol`'s `protocol-package-bindings.ts`, module
 * private), and the read side stamps them back from the package binding or the
 * artifact on every read. So a flow bound to a package reaches
 * `registerFlow` stamped `_packageId`, while its `sys_metadata` and
 * `sys_metadata_history` checksum is of the body without it.
 *
 * ⛔ Not the `_lock*` family: a lock is author-declarable and the write door
 * persists it, so it is part of the stored body and of its checksum. ⛔ Nor
 * `METADATA_READ_DECORATIONS` (`@objectstack/spec/kernel`): the flow schema
 * is closed, so a body carrying one is refused by `registerFlow` before any
 * checksum is taken.
 */
const SERVED_PROVENANCE_STAMPS = ['_packageId', '_packageVersion', '_provenance'] as const;

/** `definition` without {@link SERVED_PROVENANCE_STAMPS}; the same reference when it carries none. */
function withoutServedStamps(definition: unknown): unknown {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) return definition;
    const body = definition as Record<string, unknown>;
    if (!SERVED_PROVENANCE_STAMPS.some((key) => key in body)) return definition;
    const authored = { ...body };
    for (const key of SERVED_PROVENANCE_STAMPS) delete authored[key];
    return authored;
}

/**
 * [#28405, ADR-0146 D9 item 4] The content identity of a flow body, as a run
 * records it at start (`SuspendedRun.flowChecksum`) and a resume looks
 * its body up by.
 *
 * It is the value the metadata repository stores in `sys_metadata.checksum`
 * and keys `sys_metadata_history` by — `hashSpec(body, 'flow')` — computed the
 * same way here, over the body handed to `registerFlow` (the stored body, for
 * a flow the protocol's execution read serves) less the provenance stamps the
 * read adds and the write never stores ({@link SERVED_PROVENANCE_STAMPS},
 * #39388), so a stored version is found again by `getByHash` whether or not
 * the flow is bound to a package. A code-loaded body has no history row, and
 * gets a hash computed the same way.
 *
 * `FlowSchema.version` is not this: it is an author integer that two bodies
 * can share, and an unbumped edit keeps.
 *
 * `undefined` when the body cannot be hashed (a value `canonicalize` refuses):
 * such a run records no identity and resumes as a run recorded before this
 * field existed does.
 */
export function flowContentChecksum(definition: unknown): string | undefined {
    try {
        return hashSpec(withoutServedStamps(definition), 'flow');
    } catch {
        return undefined;
    }
}
