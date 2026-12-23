// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] The posts of a run that goes on after a pause.
 *
 * A run keeps the permission sets its context was stored with, by name and by
 * address (`SeededRunContext.permissionSetAddresses`). The POSTS an address
 * states, the (position, unit) pairs the set is held through, are a reading of
 * the moment it was made, and an assignment can end or move while the run
 * waits. So a segment that goes on states none of the stored posts: the
 * security plugin then reads the ones held now, and a set whose assignment has
 * ended brings no depth.
 *
 * Each time a run goes on, the person's grants are read once, afresh, and only
 * where a record depth needs them (`resolveRecordDepth`,
 * `@objectstack/plugin-security`). That read is shared by the operations that
 * carry one address LIST, so each segment that goes on is handed a list of its
 * own: a paused run held in memory keeps the very objects of the segment that
 * paused it.
 */

import type { AutomationContext } from '@objectstack/spec/contracts';
import { runPermissionSetAddresses, type SeededRunContext } from './runtime-identity.js';

/**
 * `segment` with an address list of its own, and without the posts `parked`,
 * the context the run was stored with, states for its sets. A copy: the parked
 * context stays as it is. Addresses resolved for the segment (a decider's)
 * keep the posts they state, read at this moment. A segment that carries no
 * addresses is answered as it is: the grants are then read afresh for each of
 * its operations.
 */
export function withoutStoredPosts(segment: AutomationContext, parked: AutomationContext): AutomationContext {
    const addresses = runPermissionSetAddresses(segment);
    if (!addresses) return segment;
    const stored = addresses === runPermissionSetAddresses(parked);
    const permissionSetAddresses = addresses.map((stated) => {
        const address = { ...stated };
        if (stored) delete address.posts;
        return address;
    });
    return { ...segment, permissionSetAddresses } as SeededRunContext;
}
