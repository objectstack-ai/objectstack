// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineObjectExtension } from '@objectstack/spec/data';

/**
 * A field of this app's own on Organizations, shown under a heading of its own.
 *
 * `sys_organization` declares field groups, so `place` applies: it adds the
 * Finance group after the platform's Configuration group and puts the field in
 * it. The organization page and the edit form both show the group.
 *
 * No permission set ships with it: only platform administrators may edit an
 * organization, so only they can write the field.
 */
export const OrganizationExtension = defineObjectExtension({
  extend: 'sys_organization',
  fields: {
    showcase_cost_center: {
      name: 'showcase_cost_center',
      label: 'Cost Center',
      type: 'text',
      maxLength: 32,
      description: 'The cost center this organization\'s expenses are booked to.',
    },
  },
  place: [
    { group: { key: 'showcase_finance', label: 'Finance', fields: ['showcase_cost_center'] }, after: 'configuration' },
  ],
});
