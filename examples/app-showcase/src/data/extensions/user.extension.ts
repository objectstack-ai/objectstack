// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineObjectExtension } from '@objectstack/spec/data';

/**
 * A field of this app's own on Users, an object the platform owns.
 *
 * A person who signs up has no employee number yet, so the field is optional: a
 * required field with no default would stop every sign-up, and `os validate`
 * refuses it. Two people never share a number, so it is `unique`.
 *
 * Who may write it is decided by ordinary permissions. With none declared, each
 * person could edit the number on their own row, so the app ships the two sets
 * that lock it: `showcase_employee_number_lock` and `showcase_people_admin`
 * (src/security/permission-sets.ts).
 *
 * `sys_user` declares no field groups, so there is no `place` here: the user
 * page shows an added field under Other, in its Details tab.
 *
 * Guide: content/docs/data-modeling/object-extensions.mdx, "Fields on Users and Organizations".
 */
export const UserExtension = defineObjectExtension({
  extend: 'sys_user',
  fields: {
    showcase_employee_number: {
      name: 'showcase_employee_number',
      label: 'Employee Number',
      type: 'text',
      unique: true,
      maxLength: 32,
      description: 'The number the company\'s HR records use for this person.',
    },
  },
});
