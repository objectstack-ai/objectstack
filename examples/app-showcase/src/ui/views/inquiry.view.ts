// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineView } from '@objectstack/spec';

const data = { provider: 'object' as const, object: 'showcase_inquiry' };

/**
 * Inquiry views: the lists. The PUBLIC web-to-lead form on this object is a
 * `form` item, `ui/forms/inquiry.form.ts` (ADR-0159).
 */
export const InquiryViews = defineView({
  // Default list shown when the object is opened — carries `data` so the view
  // registrar can resolve the target object (without it the whole view is
  // dropped).
  list: {
    label: 'Inquiries',
    type: 'grid',
    data,
    columns: [
      { field: 'name' },
      { field: 'email' },
      { field: 'company' },
      { field: 'status' },
    ],
  },
  listViews: {
    triage: {
      type: 'grid',
      label: 'Inquiry Triage',
      data,
      columns: [
        { field: 'name' },
        { field: 'email' },
        { field: 'company' },
        { field: 'status' },
      ],
    },
  },
});
