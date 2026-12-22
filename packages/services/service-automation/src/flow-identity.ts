// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { hashSpec } from '@objectstack/metadata-core';
import { stripDerivedProvenance } from '@objectstack/metadata-protocol';

/**
 * [#28405, ADR-0146 D9 item 4] The content identity of a flow body, as a run
 * records it at start (`SuspendedRun.flowChecksum`) and a resume looks
 * its body up by.
 *
 * It is the value the metadata repository stores in `sys_metadata.checksum`
 * and keys `sys_metadata_history` by — `hashSpec(body, 'flow')` — computed the
 * same way here, over the body handed to `registerFlow` (the stored body, for
 * a flow the protocol's execution read serves) less the derived provenance
 * stamps the read adds and the write never stores (#39388). The strip is the
 * metadata write door's own {@link stripDerivedProvenance}, so the two sides
 * drop the same keys by construction, and a stored version is found again by
 * `getByHash` whether or not the flow is bound to a package. A code-loaded
 * body has no history row, and gets a hash computed the same way.
 *
 * ⛔ The `_lock*` family stays in the hash: a lock is author-declarable and the
 * write door persists it, so it is part of the stored body. ⛔ Nor is
 * `METADATA_READ_DECORATIONS` (`@objectstack/spec/kernel`) stripped here: the
 * flow schema is closed, so a body carrying one is refused by `registerFlow`
 * before any checksum is taken.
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
        return hashSpec(stripDerivedProvenance(definition), 'flow');
    } catch {
        return undefined;
    }
}
