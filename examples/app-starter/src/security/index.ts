// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The permission sets in this directory. `objectstack generate permission NAME`
// writes one here and adds its export line below. objectstack.config.ts hands
// every export of this file to the stack, so a permission set exported here is
// part of it, and a permission file this index does not export is never loaded.
export { StarterMemberPermissionSet } from './member.permission.js';
export { StarterStaffPermissionSet } from './permission-sets.js';
