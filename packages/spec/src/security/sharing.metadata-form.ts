// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * Form Layout for Sharing Rule Metadata Type
 *
 * A declared sharing rule is authored in a package: the metadata API refuses to
 * create one, and an organization writes its own in Setup. This form is what
 * Studio shows a packaged rule with, and it says in the reader's language what
 * the schema's `.describe()` says to a developer.
 *
 * `sharedWith.expandAs` belongs to `type: 'field'` alone and
 * `sharedWith.withinRecordCompany` to `type: 'position'` alone; the schema
 * refuses either beside another type. So each row is shown for its own type.
 * Studio keeps a row in sight while it holds a value, so one left over from a
 * type the author has since changed can still be cleared.
 */
export const sharingRuleForm = defineMetadataForm({
  schemaId: 'sharing_rule',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'What the rule is called, and whether it grants access.',
      columns: 2,
      fields: [
        { field: 'label', type: 'text', colSpan: 1, helpText: 'The name people see, for example Large deals to finance.' },
        { field: 'name', type: 'text', required: true, immutable: true, colSpan: 1, helpText: 'Unique identifier in snake_case.' },
        { field: 'description', type: 'textarea', colSpan: 2, helpText: 'Why the rule exists, for the administrators who look after it.' },
        { field: 'active', type: 'boolean', colSpan: 2, helpText: 'Turn off to withdraw the access this rule granted and keep the rule.' },
      ],
    },
    {
      name: 'records',
      label: 'Records to share',
      description: 'The rule shares the records of one object that match a condition.',
      columns: 2,
      fields: [
        { field: 'object', widget: 'ref:object', required: true, colSpan: 1, helpText: 'The object whose records this rule shares.' },
        { field: 'type', label: 'Rule type', type: 'select', required: true, colSpan: 1, helpText: 'How the rule picks its records. A rule always picks them by a condition.', options: [
          { label: 'By condition', value: 'criteria' },
        ] },
        { field: 'condition', required: true, colSpan: 2, helpText: 'Only records that meet this condition are shared.' },
      ],
    },
    {
      name: 'access',
      label: 'Who gets access',
      description: 'Who the matching records are shared with, and what those people may do.',
      fields: [
        {
          field: 'sharedWith',
          type: 'composite',
          required: true,
          helpText: 'Name one recipient for the whole rule, or a field that names the recipient on each record.',
          fields: [
            { field: 'type', label: 'Recipient type', type: 'select', required: true, helpText: 'Choosing a team, position, business unit or queue shares with everyone in it.', options: [
              { label: 'User', value: 'user' },
              { label: 'Team', value: 'team' },
              { label: 'Position', value: 'position' },
              { label: 'Business unit', value: 'business_unit' },
              { label: 'Business unit and subordinates', value: 'unit_and_subordinates' },
              { label: 'Queue', value: 'queue' },
              { label: 'Field on the record', value: 'field' },
            ] },
            { field: 'value', label: 'Recipient', type: 'text', required: true, helpText: 'ID or code of the user, team, position or business unit, or the name of the queue. For a field on the record, the name of that field in snake_case.' },
            { field: 'expandAs', label: 'Business unit reach', type: 'select', visibleWhen: "data.type == 'field'", helpText: 'Choose this when the field holds a business unit: each record is shared with the members of that unit, or also with every unit below it. Leave it blank when the field holds users.', options: [
              { label: 'That unit only', value: 'business_unit' },
              { label: 'That unit and the units below it', value: 'unit_and_subordinates' },
            ] },
            { field: 'withinRecordCompany', label: "Only within the record's company", type: 'boolean', visibleWhen: "data.type == 'position'", helpText: "Share each record only with the holders of the position who are posted in the record's company or above it. Records without a company go to the holders at the top of the group. Changes nothing while there are fewer than two companies." },
          ],
        },
        { field: 'accessLevel', type: 'select', helpText: 'What the recipients may do with the shared records.', options: [
          { label: 'Read', value: 'read' },
          { label: 'Read and edit', value: 'edit' },
        ] },
      ],
    },
  ],
});
