// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * A company the organization works with — a customer, a prospect, a supplier
 * or a partner.
 *
 * The API names carry the package namespace as their prefix, so a tenant that
 * installs this starter beside a CRM package keeps both: the CRM's own account
 * and contact objects use other names.
 *
 * There is no owner field here: every package object gets the platform's
 * `owner_id` column, set to the creator on insert.
 */
export const Company = ObjectSchema.create({
  name: 'biz_company',
  // Org-wide default (OWD): who can see records they don't own.
  // `public_read_write` shares every company inside the organization, a
  // starter workspace where everyone sees every company; `private` makes them
  // owner-only until a permission grant or a sharing rule widens access.
  // Declaring it is required, deliberately: the build refuses an object that
  // declares no OWD, so the baseline is always an authored decision. The other
  // values, and how to widen access safely:
  // https://objectstack.ai/docs/permissions/sharing-rules
  sharingModel: 'public_read_write',
  label: 'Company',
  pluralLabel: 'Companies',
  icon: 'building-2',
  color: 'blue',
  description: 'A company the organization works with.',
  highlightFields: ['type', 'industry', 'phone', 'owner_id'],

  fields: {
    name: Field.text({
      label: 'Company Name',
      required: true,
      searchable: true,
      maxLength: 200,
    }),
    type: Field.select({
      label: 'Type',
      options: [
        { label: 'Prospect', value: 'prospect', color: '#F59E0B', default: true },
        { label: 'Customer', value: 'customer', color: '#10B981' },
        { label: 'Partner', value: 'partner', color: '#3B82F6' },
        { label: 'Supplier', value: 'supplier', color: '#8B5CF6' },
        { label: 'Other', value: 'other', color: '#6B7280' },
      ],
    }),
    industry: Field.select({
      label: 'Industry',
      options: [
        { label: 'Technology', value: 'technology' },
        { label: 'Manufacturing', value: 'manufacturing' },
        { label: 'Retail', value: 'retail' },
        { label: 'Finance', value: 'finance' },
        { label: 'Healthcare', value: 'healthcare' },
        { label: 'Education', value: 'education' },
        { label: 'Other', value: 'other' },
      ],
    }),
    website: Field.url({
      label: 'Website',
    }),
    phone: Field.phone({
      label: 'Phone',
    }),
    address: Field.textarea({
      label: 'Address',
    }),
    description: Field.textarea({
      label: 'Description',
    }),
  },

  // The Details sections of the record page and of the create and edit form.
  fieldGroups: [
    { key: 'basic', label: 'Basic Information', fields: ['name', 'type', 'industry', 'owner_id'] },
    { key: 'contact_info', label: 'Contact Information', fields: ['phone', 'website', 'address'] },
    { key: 'more', label: 'More', fields: ['description'] },
  ],

  // The company's record page lists its contacts.
  relatedLists: [
    { list: 'biz_contact', columns: ['name', 'title', 'email', 'phone'] },
  ],
});
