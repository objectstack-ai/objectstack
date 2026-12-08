// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Who may do what with the companies, contacts and help articles. Two sets,
// because the platform keeps two decisions apart: what every member of the
// organization may do, and who may take the data out.
//
// The names carry this project's namespace, like the objects they grant:
// scaffolding renamed them from the template's own.

import { definePermissionSet } from '@objectstack/spec/security';

/**
 * What every signed-in member may do: read, add and edit companies, contacts
 * and help articles.
 *
 * `isDefault: true` binds this set to every signed-in member when the app
 * boots, so a colleague the owner invites opens the companies and contacts
 * with no grant of their own. Without it a member holds none of these
 * objects: the menu shows only the platform's Tasks and Notes, and opening a
 * company answers that the object does not exist or is not theirs to see.
 *
 * It grants no delete and no export: a set every member holds may not carry
 * either, and the platform refuses one that does. Deleting is left to the
 * built-in administrator sets; exporting is `StarterStaffPermissionSet` below.
 *
 * An object you add is not in this set until you add it here: `objectstack
 * generate object` prints the entry to add.
 */
export const StarterMemberPermissionSet = definePermissionSet({
  name: 'blank_member',
  label: 'Starter Member',
  description: 'Reads, adds and edits companies, contacts and help articles.',
  isDefault: true,
  objects: {
    blank_company: { allowRead: true, allowCreate: true, allowEdit: true },
    blank_contact: { allowRead: true, allowCreate: true, allowEdit: true },
    blank_article: { allowRead: true, allowCreate: true, allowEdit: true },
  },
});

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
export const StarterStaffPermissionSet = definePermissionSet({
  name: 'blank_staff',
  label: 'Starter Staff',
  description: 'Reads and exports companies, contacts and help articles.',
  objects: {
    blank_company: { allowRead: true, allowExport: true },
    blank_contact: { allowRead: true, allowExport: true },
    blank_article: { allowRead: true, allowExport: true },
  },
});
