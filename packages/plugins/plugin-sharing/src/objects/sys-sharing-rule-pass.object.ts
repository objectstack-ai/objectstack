// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_sharing_rule_pass — whether a sharing rule is owed a whole-rule pass, and
 * how far the pass that is running, or that stopped, has come.
 *
 * One row per rule, stored or declared, keyed as its grants are
 * (`sys_record_share.source_id`): a stored rule's id, a declared rule's name.
 * `rule-pass-progress.ts` holds what each write means and when a stored place
 * may be used.
 *
 * Deployment-level engine state: no organization column (a declared rule's
 * pass runs across the organizations it is served in), not exposed through the
 * API, and nothing reads it but the sharing passes.
 *
 * @namespace sys
 */
export const SysSharingRulePass = ObjectSchema.create({
  name: 'sys_sharing_rule_pass',
  label: 'Sharing Rule Pass',
  pluralLabel: 'Sharing Rule Passes',
  icon: 'list-restart',
  isSystem: true,
  managedBy: 'engine-owned',
  systemFields: { tenant: false },
  description: 'Whether each sharing rule is owed a whole recompute, and how far a stopped one came.',
  displayNameField: 'rule',
  nameField: 'rule',
  highlightFields: ['rule', 'owed', 'settled_through', 'finished_at'],

  fields: {
    rule: Field.text({
      label: 'Sharing Rule',
      required: true,
      maxLength: 255,
      description: 'The id of the stored sharing rule, or the name of the declared one.',
    }),

    owed: Field.boolean({
      label: 'Owed',
      required: true,
      defaultValue: false,
      description: 'Whether a whole recompute of the rule is running, stopped or waiting to run.',
    }),

    pass: Field.text({
      label: 'Pass',
      required: true,
      maxLength: 64,
      description: 'The pass that may write its place here. Every new pass, and every write that calls for one, replaces it.',
    }),

    version: Field.text({
      label: 'Version',
      maxLength: 64,
      description: 'The hash of the rule the place was reached for. A place reached for another version is not used.',
    }),

    settled_through: Field.text({
      label: 'Settled Through',
      maxLength: 255,
      description: 'The id of the last record whose grants the pass settled. Empty when it starts from the first record.',
    }),

    records_changed: Field.number({
      label: 'Records Changed',
      description: 'Records that changed under the pass up to this place.',
    }),

    finished_at: Field.datetime({
      label: 'Finished At',
      description: 'When the last whole recompute of the rule finished.',
    }),
  },

  indexes: [
    // One row per rule for the whole deployment (ADR-0120 D1: no organization
    // column to scope by).
    { fields: ['rule'], unique: 'global' },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false,
    searchable: false,
    apiEnabled: false,
    apiMethods: [],
  },
});
