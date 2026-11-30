// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineView } from '@objectstack/spec';

export const LeadViews = defineView({
  list: {
    label: 'All Leads',
    type: 'grid',
    data: { provider: 'object', object: 'crm_lead' },
    columns: [
      { field: 'name' },
      { field: 'company' },
      { field: 'status' },
      { field: 'source' },
      { field: 'lead_score' },
      { field: 'assigned_to' },
      { field: 'email' },
    ],
  },
  listViews: {
    all: {
      label: 'All Leads',
      data: { provider: 'object', object: 'crm_lead' },
      type: 'grid',
      columns: [
        { field: 'name' },
        { field: 'company' },
        { field: 'status' },
        { field: 'source' },
        { field: 'lead_score' },
        { field: 'assigned_to' },
        { field: 'email' },
      ],
    },
    pipeline: {
      label: 'Lead Pipeline (Kanban)',
      type: 'kanban',
      data: { provider: 'object', object: 'crm_lead' },
      columns: ['name', 'company', 'source', 'lead_score'],
      kanban: {
        groupByField: 'status',
        summarizeField: 'lead_score',
        columns: ['name', 'company', 'source', 'lead_score'],
      },
    },
  },
  // Lists only. The public Web-to-Lead form is a `form` item
  // (forms/lead.form.ts); the create and edit forms lay a lead out by the
  // object's `fieldGroups` (objects/lead.object.ts).
});
