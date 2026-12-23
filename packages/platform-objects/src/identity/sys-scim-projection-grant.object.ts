// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec/shared';

/**
 * sys_scim_projection_grant — Role/entitlement grants projected from SCIM
 * (`@better-auth/scim` stable `scimProjectionGrant`).
 *
 * The stable line's generalization of rc.1's `scimGroupRole` +
 * `scimGroupRoleGrant` pair: one row per (source, role, user) grant a SCIM
 * push projected onto a platform user, where the source can be a group, an
 * entitlement, or a direct attribute (`source_kind` / `source_id` /
 * `source_value`). Columns mirror the installed stable schema, bridged
 * mechanically camelCase → snake_case by `objectql-adapter.ts` (see
 * `better-auth-schema-parity.test.ts`, #3653).
 *
 * @namespace sys
 */
export const SysScimProjectionGrant = ObjectSchema.create({
  name: 'sys_scim_projection_grant',
  label: 'SCIM Projection Grant',
  pluralLabel: 'SCIM Projection Grants',
  icon: 'users',
  isSystem: true,
  managedBy: 'better-auth',
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth (@better-auth/scim) — see ADR-0134.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'Role/entitlement grants projected onto platform users by SCIM provisioning',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // columns `titleFormat` named. With no pointer declared, the registry's
  // designate-only pass stamped `nameField: 'id'` (the first title-eligible
  // field), so a renderer honouring ADR-0079's order (an explicit `nameField`
  // wins over `titleFormat`) drew the raw id as the record page's H1. The
  // retired `titleFormat` template beside it is gone (refused at save and by
  // `os validate`); `identity-display-title.test.ts` holds the formula to the
  // text that template drew. The formula names the PERSON, read one hop
  // through `user_id` (ADR-0079 addendum 2026-10-18), never the stored id.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['role', 'source_kind', 'user_id', 'connection_id'],

  listViews: {
    all: {
      type: 'grid',
      name: 'all',
      label: 'All',
      data: { provider: 'object', object: 'sys_scim_projection_grant' },
      columns: ['role', 'source_kind', 'source_id', 'user_id', 'connection_id', 'updated_at'],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
  },

  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: the one policy
  // plugin-security's shipped permission sets used to spread for it, moved here
  // verbatim; the sets no longer carry a copy (#24164 ruling E′ item 3's follow-up).
  // Layer 0 is inert on this table (no organization column), so Layer 1 silence means
  // this scope, not no filter. The security plugin's row-policy collection applies it
  // when no set the caller holds carries a row policy for the object and operation —
  // so to every shipped set's holder, whose reads and explain name this scope. An
  // `extend` contribution cannot set or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_scim_projection_grant_self',
    operation: 'select',
    using: 'user_id == current_user.id',
  },

  fields: {
    id: Field.text({ label: 'ID', required: true, readonly: true, group: 'System' }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. Every source column is required, so the
    // expression needs no null guard. It names the platform user the grant is
    // projected onto, not the stored id: their `name`, or their `email` where
    // the name is blank, read ONE hop through `user_id` (ADR-0079 addendum,
    // 2026-10-18), as `sys_business_unit_member`'s title does. The hop is read
    // under the READER's own authority: a user the reader may not read, or one
    // that no longer exists, leaves the title null, never the id.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`record.role + ' → ' + (isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name)`,
      description: 'Record title: the permission set and the user it is granted to (computed on read)',
      group: 'Grant',
    }),

    connection_id: Field.text({
      label: 'Connection ID',
      required: true,
      maxLength: 255,
      group: 'Connection',
    }),

    provisioning_domain_id: Field.text({
      label: 'Provisioning Domain',
      required: true,
      maxLength: 255,
      group: 'Connection',
    }),

    scim_user_id: Field.lookup('sys_scim_user', {
      label: 'SCIM User',
      required: true,
      description: 'The per-connection user projection this grant belongs to',
      group: 'Identity',
    }),

    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      description: 'The platform user the grant is projected onto',
      group: 'Identity',
    }),

    source_kind: Field.text({
      label: 'Source Kind',
      required: true,
      maxLength: 64,
      description: 'What projected the grant (e.g. group, entitlement, attribute)',
      group: 'Grant',
    }),

    source_id: Field.text({
      label: 'Source ID',
      required: true,
      maxLength: 255,
      description: 'Identifier of the projecting source (e.g. the SCIM group id)',
      group: 'Grant',
    }),

    source_value: Field.text({
      label: 'Source Value',
      required: false,
      maxLength: 512,
      description: 'Source attribute value, when the source kind carries one',
      group: 'Grant',
    }),

    // The vendor's opaque role slug. The projection answers it with the NAME of
    // the permission set the group's mapping gives (plugin-auth
    // `scim-group-projection.ts`), never the mapping's id (#43518): a name needs
    // no read of the mapping, and outlives it.
    role: Field.text({
      label: 'Permission Set',
      required: true,
      maxLength: 255,
      description: 'The permission set the group mapping grants the user, by name',
      group: 'Grant',
    }),

    grant_key: Field.text({
      label: 'Grant Key',
      required: true,
      readonly: true,
      maxLength: 512,
      description: 'Derived grant uniqueness key maintained by @better-auth/scim; do not write directly.',
      group: 'System',
    }),

    created_at: Field.datetime({ label: 'Created At', readonly: true, group: 'System' }),
    updated_at: Field.datetime({ label: 'Updated At', readonly: true, group: 'System' }),
  },

  indexes: [
    // UNIQUE mirrors @better-auth/scim's own declaration.
    { fields: ['grant_key'], unique: 'global' },
    { fields: ['scim_user_id'] },
    { fields: ['user_id'] },
    { fields: ['connection_id'] },
  ],

  enable: {
    trackHistory: true,
    searchable: false,
    apiEnabled: true,
    apiMethods: ['get', 'list'],
  },
});
