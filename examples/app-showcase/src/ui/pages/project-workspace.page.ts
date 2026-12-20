// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { definePage } from '@objectstack/spec/ui';

/**
 * Project Workspace — a master-detail (header + line items) entry scenario.
 *
 * Demonstrates the `object-master-detail-form` renderer (ObjectUI ADR-0001):
 * create a Project (parent) together with its Tasks (children) in one screen.
 * `showcase_task.project` is a `master_detail` field, so the children are
 * created with the parent FK set in a single client-orchestrated transaction.
 */
export const ProjectWorkspacePage = definePage({
  name: 'showcase_project_workspace',
  label: 'New Project + Tasks',
  type: 'app',
  template: 'default',
  kind: 'full',
  isDefault: false,
  regions: [
    {
      name: 'header',
      width: 'full',
      components: [
        {
          type: 'page:header',
          properties: {
            // No `title`: the console's page header names the page from its
            // `label` (objectstack#36111), so a title here said it twice.
            subtitle:
              'Master-detail entry — fill the project, add its tasks inline, and save them together.',
            // `icon` removed here (#6946): `page:header` never drew one — retired from the spec.
          },
        },
      ],
    },
    {
      name: 'main',
      components: [
        {
          type: 'object-master-detail-form',
          properties: {
            objectName: 'showcase_project',
            mode: 'create',
            formType: 'simple',
            submitText: 'Create Project + Tasks',
            fields: ['name', 'account', 'status', 'health', 'budget', 'end_date'],
            // Config-driven master-detail: only the child object is named. The
            // relationship FK (showcase_task.project) and the editable grid
            // columns are auto-derived from the child object's metadata — no
            // hand-authored columns block. Add `columns`/`relationshipField`
            // here only to override the derived defaults.
            // `showcase_task` has rich fields (notes/location/cover), so the
            // entry declares the per-row `form` factor (`inlineMode`): a
            // read-only Tasks list with an "Add task" button that opens the
            // child's full form inline. An undeclared factor is the editable
            // grid (objectstack#41410), which thin children like invoice lines
            // use — see invoice.object.ts.
            // A running total is drawn only where it is declared (nothing is
            // derived from the columns), so the Tasks entry names the column it
            // sums: the estimated hours.
            details: [
              { title: 'Tasks', childObject: 'showcase_task', addLabel: 'Add task', inlineMode: 'form', amountField: 'estimate_hours' },
            ],
          },
        },
      ],
    },
  ],
});
