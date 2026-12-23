// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 Addendum] The posts of a run that goes on after a pause.
 *
 * A run keeps the permission sets its context was stored with, by name and by
 * address (`SeededRunContext.permissionSetAddresses`). The POSTS an address
 * states, the (position, unit) pairs the set is held through, are a reading of
 * the moment it was made, and an assignment can end or move while the run
 * waits. So a segment that goes on states no posts: the security plugin then
 * reads the ones held now, once for the segment and only where a record depth
 * needs them (`resolveRecordDepth`, `@objectstack/plugin-security`), and a set
 * whose assignment has ended brings no depth.
 */

import type { AutomationContext } from '@objectstack/spec/contracts';
import { runPermissionSetAddresses, type SeededRunContext } from './runtime-identity.js';

/**
 * `segment` without the posts `parked`, the context the run was stored with,
 * states for its sets. A copy: the parked context stays as it is. A segment
 * whose addresses were resolved for it (a decider's), and one that states no
 * posts, is answered as it is.
 */
export function withoutStoredPosts(segment: AutomationContext, parked: AutomationContext): AutomationContext {
    const addresses = runPermissionSetAddresses(segment);
    if (!addresses || addresses !== runPermissionSetAddresses(parked)) return segment;
    if (!addresses.some((address) => address?.posts !== undefined)) return segment;
    const permissionSetAddresses = addresses.map((stated) => {
        const address = { ...stated };
        delete address.posts;
        return address;
    });
    return { ...segment, permissionSetAddresses } as SeededRunContext;
}
