// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { definePermissionSet } from '@objectstack/spec';

/**
 * The starter's one role set: who may read and EXPORT companies, contacts and
 * help articles.
 *
 * No built-in permission set grants export — not the `everyone` baseline every
 * member holds, and not the built-in admin sets — so an app that wants an
 * Export button on its lists says who may export, here, in its own set. Export
 * is `read ∧ allowExport`: the read grant beside each export grant is what
 * makes it count.
 *
 * Nobody holds this set until an administrator grants it, to a user or to a
 * position that distributes it: whoever runs the organization decides who
 * takes its address book out. The `everyone` baseline never does that for all
 * members, and may not carry `allowExport` at all.
 */
export const StarterStaffPermissionSet = definePermissionSet({
  name: 'biz_staff',
  label: 'Sample: Companies & Knowledge (Staff)',
  description: 'Reads and exports companies, contacts and help articles.',
  objects: {
    biz_company: { allowRead: true, allowExport: true },
    biz_contact: { allowRead: true, allowExport: true },
    biz_article: { allowRead: true, allowExport: true },
  },
});
