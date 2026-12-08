// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// What every member may do with the companies, contacts and help articles.
// One of two sets, because the platform keeps two decisions apart: what every
// member of the organization may do (this file), and who may take the data
// out (`permission-sets.ts`).
//
// The set's name carries this project's namespace, like the objects it grants:
// scaffolding renamed it from the template's own.

import { definePermissionSet } from '@objectstack/spec';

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
 * built-in administrator sets; exporting is the set in `permission-sets.ts`.
 *
 * An object you add is not in this set until you add it here: `objectstack
 * generate object` prints the entry to add.
 */
export const StarterMemberPermissionSet = definePermissionSet({
  name: 'biz_member',
  label: 'Starter Member',
  description: 'Reads, adds and edits companies, contacts and help articles.',
  isDefault: true,
  objects: {
    biz_company: { allowRead: true, allowCreate: true, allowEdit: true },
    biz_contact: { allowRead: true, allowCreate: true, allowEdit: true },
    biz_article: { allowRead: true, allowCreate: true, allowEdit: true },
  },
});
