// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Who may take the companies, contacts and help articles out. One of two
// sets, because the platform keeps two decisions apart: what every member of
// the organization may do (`member.permission.ts`), and who may take the data
// out (this file).
//
// The set's name carries this project's namespace, like the objects it grants:
// scaffolding renamed it from the template's own.

import { definePermissionSet } from '@objectstack/spec/security';

/**
 * Who may read and EXPORT companies, contacts and help articles: the
 * platform's Starter app's own set, under this project's namespace.
 *
 * No built-in permission set grants export, the administrator sets included,
 * so the Export button on a list appears only for a holder of a set like this
 * one. Export is `read ∧ allowExport`: the read grant beside each export grant
 * is what makes it count.
 *
 * Nobody holds this set until an administrator grants it, to a user or to a
 * position that distributes it: whoever runs the organization decides who
 * takes its address book out, the owner included. Grant it in Setup, under
 * the user's permission sets. It cannot be marked `isDefault`: a set every
 * member holds may not export.
 */
const staffPermissionSet = definePermissionSet({
  name: 'blank_staff',
  label: 'Starter Staff',
  description: 'Reads and exports companies, contacts and help articles.',
  objects: {
    blank_company: { allowRead: true, allowExport: true },
    blank_contact: { allowRead: true, allowExport: true },
    blank_article: { allowRead: true, allowExport: true },
  },
});

export default staffPermissionSet;
