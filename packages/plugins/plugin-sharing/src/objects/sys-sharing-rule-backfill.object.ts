// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_sharing_rule_backfill — which version of each DECLARED sharing rule has
 * had its grants backfilled on this deployment.
 *
 * A declared rule (ADR-0131 D2) is reconciled across every organization once
 * per version, in the background after the server listens
 * (`declared-rule-backfill.ts`). One row per declared rule holds the version
 * hash of the declaration that pass completed for; a boot whose declaration
 * hashes to the same value runs nothing for it. A pass that leaves any
 * organization unreconciled writes no row, so the next boot tries again.
 *
 * Deployment-level engine state: no organization column (a declared rule is
 * the deployment's, whatever organizations it is served in), not exposed
 * through the API, and nothing reads it but that pass.
 *
 * @namespace sys
 */
export const SysSharingRuleBackfill = ObjectSchema.create({
  name: 'sys_sharing_rule_backfill',
  label: 'Sharing Rule Backfill',
  pluralLabel: 'Sharing Rule Backfills',
  icon: 'history',
  isSystem: true,
  managedBy: 'engine-owned',
  systemFields: { tenant: false },
  description: 'The version of each declared sharing rule whose grants have been backfilled.',
  displayNameField: 'rule',
  nameField: 'rule',
  highlightFields: ['rule', 'version', 'completed_at'],

  fields: {
    rule: Field.text({
      label: 'Sharing Rule',
      required: true,
      maxLength: 255,
      description: 'The name of the declared sharing rule.',
    }),

    version: Field.text({
      label: 'Version',
      required: true,
      maxLength: 64,
      description: 'The hash of the declaration the backfill completed for.',
    }),

    completed_at: Field.datetime({
      label: 'Completed At',
      required: true,
      description: 'When the backfill for this version completed.',
    }),
  },

  indexes: [
    // One row per declared rule for the whole deployment (ADR-0120 D1: no
    // organization column to scope by).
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
