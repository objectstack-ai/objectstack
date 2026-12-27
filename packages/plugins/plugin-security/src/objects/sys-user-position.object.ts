// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec';
import { reservedIdentityNamesCelList, reservedIdentityNameMessage } from './reserved-identity-names.js';

/**
 * sys_user_position — User ↔ Position assignment (ADR-0057 D4).
 *
 * The platform-owned source of truth for "who holds which position"
 * (ADR-0090 D3; formerly sys_user_role), decoupled from better-auth's
 * `sys_member.role` (org-administration tier). At request time the runtime
 * resolver (`resolveExecutionContext`) reads assignments from this table
 * (∪ `sys_member.role` during the transition window) into
 * `ExecutionContext.positions[]`.
 *
 * `position` stores the position's machine name (matches
 * `sys_position.name`), mirroring how `ctx.positions` is keyed everywhere
 * downstream. `organization_id` is the organization the assignment belongs
 * to: it applies only while that organization is the active one, and an
 * organization-less row applies nowhere (ADR-0131 D1).
 *
 * `business_unit_id` is the ASSIGNMENT-LEVEL BU anchor (ADR-0090 Addendum;
 * reserved by ADR-0057 D4). Positions never bind to a business unit at the
 * definition level — that recreates the position-per-department explosion.
 * The anchor has exactly three consumers: the depth anchor for this
 * assignment's readScope/writeScope (enterprise hierarchy resolver), the
 * ADR-0090 D12 delegated-administration boundary ("assignments you create
 * must target your subtree" — enforced by the delegated-admin gate), and the
 * audit fact ("manager OF WHAT"). Capability bits are never BU-scoped.
 *
 * @namespace sys
 */
export const SysUserPosition = ObjectSchema.create({
  name: 'sys_user_position',
  label: 'User Position',
  pluralLabel: 'User Positions',
  icon: 'user-cog',
  color: 'purple',
  isSystem: true,
  // [ADR-0103, #3355] Admin/user-writable DATA on a platform-defined schema:
  // delegated "add position" writes this under the caller's context. The bucket
  // default is full CRUD, so no `userActions` block is needed — the affordance is
  // a declaration only; the DelegatedAdminGate is the authz.
  managedBy: 'system-data',
  // [ADR-0057 D4, ADR-0090 D3] The platform-owned assignment record, in the
  // words Setup shows.
  description: 'Which positions each user holds, one row per assignment.',
  // [ADR-0079] The record title is `display_title`, a text formula naming the
  // user and the position. With no pointer declared, the
  // registry's designate-only pass stamped `nameField: 'id'` (the first
  // title-eligible field), so a renderer honouring ADR-0079's order (an
  // explicit `nameField` wins over `titleFormat`) drew the raw id as the record
  // page's H1. The retired `titleFormat` template beside it is gone (refused at
  // save and by `os validate`); `sys-security-assignment-display-title.test.ts`
  // pins the title.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['user_id', 'position', 'business_unit_id', 'organization_id'],

  fields: {
    id: Field.text({
      label: 'Assignment ID',
      required: true,
      readonly: true,
      description: 'UUID of the user-position assignment.',
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. It names the PERSON — the user's `name`,
    // their `email` where the name is blank — ONE hop through `user_id`, the
    // traversal the formula read path serves (ADR-0079 addendum), exactly as
    // `sys_user_permission_set`'s title does. The hop is read as the READER: a
    // user the reader may not read, or one that no longer exists, leaves the
    // title null rather than leaking the name. `position` is this row's own
    // column, read as stored: it is a catalog NAME, not a lookup and not a
    // select, so no formula can reach the catalog's label for it.
    // `sys-security-assignment-display-title.test.ts` pins the title.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`(isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name) + ' → ' + record.position`,
      description: 'Record title: the user and the position they hold (computed on read)',
    }),

    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
      description: 'The user who holds this position.',
    }),

    position: Field.text({
      label: 'Position',
      required: true,
      maxLength: 100,
      // [ADR-0131 D4, #15204 B2] Picked, not typed: the form lists the
      // positions the security catalog serves and stores the chosen NAME.
      // Falls back to a text input where the widget is not registered.
      widget: 'position-ref',
      description: 'Position machine name, resolved in the security catalog.',
    }),

    // [ADR-0090 Addendum; the delegated-admin boundary is ADR-0090 D12]
    // `restrict`, not the lookup default `set_null`: deleting a unit that still
    // anchors an assignment is refused (`409 DELETE_RESTRICTED`, naming this
    // object and the count) until the assignment is re-anchored or removed.
    // Under `set_null` the delete answered 200 and left each assignment
    // unanchored, which the delegated-admin gate lets only a tenant admin
    // modify, so the unit's delegated administrator could no longer revoke an
    // assignment they issued, and the audit fact "manager OF WHAT" was lost.
    business_unit_id: Field.lookup('sys_business_unit', {
      label: 'Business Unit',
      required: false,
      deleteBehavior: 'restrict',
      description:
        'Assignment-level BU anchor: where this position assignment applies. ' +
        'Depth anchor for readScope/writeScope, delegated-admin boundary, and audit fact. ' +
        'Null = no unit: the depth applies in the business units the person belongs to; delegated admins MUST anchor assignments inside their subtree. ' +
        'A business unit that still anchors an assignment cannot be deleted until the assignment is moved to another unit or removed.',
    }),

    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      description: 'The organization this assignment belongs to.',
    }),

    // Provenance, not a business link — the same contract as
    // `sys_user_permission_set.granted_by`: a non-system insert is stamped
    // with its writer by the DelegatedAdminGate whatever the payload carried,
    // a system writer (invitation placement) keeps the issuer it wrote, and
    // `readonly` keeps a non-system update from rewriting it and files a
    // granter that no longer resolves under the integrity audit's `provenance`
    // bucket.
    granted_by: Field.lookup('sys_user', {
      label: 'Granted By',
      required: false,
      readonly: true,
      description: 'User who granted this position assignment (stamped by the delegated-admin gate for delegate writes).',
    }),

    // [ADR-0091 D1; enforced by the D2 predicate]
    valid_from: Field.datetime({
      label: 'Valid From',
      required: false,
      description:
        'The assignment takes effect at this time. Leave empty for it to take effect at once. ' +
        'It starts on time, with no scheduled job to wait for.',
    }),

    // [ADR-0091 D1; mandatory on D3 delegation rows; enforced by the D2 predicate]
    valid_until: Field.datetime({
      label: 'Valid Until',
      required: false,
      description:
        'The assignment ends at this time (UTC). Leave empty for no end date. ' +
        'Required on a delegated assignment. It ends on time, with no scheduled job to wait for.',
    }),

    reason: Field.text({
      label: 'Reason',
      required: false,
      maxLength: 500,
      // [ADR-0091 D1; required on D3 delegation and D4 break-glass rows]
      description: 'Why this grant exists. Free text; REQUIRED on delegation and break-glass rows.',
    }),

    // [ADR-0091 D3] Delegation of duty.
    delegated_from: Field.lookup('sys_user', {
      label: 'Delegated From',
      required: false,
      description:
        'The delegator whose authority this row carries (职务代理). ' +
        'A row with delegated_from set is not itself delegatable and not self-renewable — chains are cut both ways.',
    }),

    // [#9046] The same declared-but-inert D5 pair as on
    // sys_user_permission_set, with the same disposition. The whole-tree sweep
    // finds these two columns in the two declarations and the generated i18n
    // bundles and nowhere else: nothing writes them, nothing reads them, no
    // surface derives "never certified" or "certification stale" - while
    // valid_from/valid_until (isGrantActive) and reason/delegated_from (the
    // delegated-admin gate, the security-posture lint) on this same object all
    // resolve to real enforcement. The old descriptions stated D5's intent as
    // though it were the behavior, which on a compliance surface reads as
    // evidence of an access review that never happened. ADR-0049
    // enforce-or-remove, settled as sys_capability.active was (maintainer
    // ruling, 2026-08-13): the claim is withdrawn in prose rather than the
    // workflow built or the columns dropped. Full rationale sits with the
    // sibling declaration in sys-user-permission-set.object.ts.
    // [ADR-0091 D5] The recertification pair.
    // [#25331] `hidden` keeps the pair off the Setup forms and detail pages until
    // something reads it; the columns and their stored values stay.
    last_certified_at: Field.datetime({
      label: 'Last Certified At',
      required: false,
      hidden: true,
      description:
        'Not in use yet: kept for a future access-review feature. Nothing fills in or checks this date, ' +
        'so an empty value does not mean the assignment went unreviewed.',
    }),

    certified_by: Field.lookup('sys_user', {
      label: 'Certified By',
      required: false,
      hidden: true,
      description:
        'Not in use yet: kept for a future access-review feature. A reviewer entered here is not verified ' +
        'and changes nothing about what the assignment grants.',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
  },

  indexes: [
    // [#44073] One person holds one position once IN EACH business unit, so the
    // unit is part of the key. It widened from `(user_id, position,
    // organization_id)`; `driver-sql`'s widening arm retires that index from an
    // upgraded database.
    //
    // An assignment without a unit: `business_unit_id` is NULL there, and a
    // UNIQUE treats NULLs as distinct, so this key alone would admit a second one.
    // It would only repeat the first (each applies in every unit the person
    // belongs to), and removing one would leave the other in force. So there is
    // at most ONE per person, position and organization, kept by
    // `uniq_sys_user_position_unitless`, which no declaration here can spell:
    // metadata-protocol builds it at schema sync
    // (`user-position-unitless-index.ts`). It may stand beside assignments that
    // name a unit: they add up.
    { fields: ['user_id', 'position', 'business_unit_id', 'organization_id'], unique: 'global' },
    { fields: ['user_id'] },
    { fields: ['position'] },
    { fields: ['business_unit_id'] },
    { fields: ['organization_id'] },
  ],

  enable: {
    trackHistory: true,
    searchable: true,
    apiEnabled: true,
    // `bulk` = the batch shape of the verbs above; the gate is `bulk ∧ child`
    // (#3391 P1), so omitting it 405s /batch and the *Many routes (#3026).
    apiMethods: ['get', 'list', 'create', 'update', 'delete', 'bulk'],
  },

  // ── [#15972] Reserved built-in identity names ────────────────────
  //
  // THE ROW IS THE EXPOSURE. `position` is free text (it references
  // `sys_position.name` by convention, not by lookup), this object is
  // `apiEnabled`, and its bucket is admin/user-writable — so refusing the
  // reserved names on the position DEFINITION alone closes nothing here: the
  // platform seeds a `platform_admin` catalog row in every organization, and
  // an assignment row may name it (or any built-in identity) with no
  // definition needed at all.
  //
  // Nothing legitimate writes one. The built-in identities are a PROJECTION
  // with their own sources of truth — the unscoped `admin_full_access` grant
  // for `platform_admin` (`bootstrapPlatformAdmin` writes a
  // `sys_user_permission_set` row, never one of these), `sys_member.role` for
  // the `org_*` trio — and the resolver unions those in itself. So an
  // assignment row spelling one of these names is, in every case, a name
  // pretending to be an identity, and the refusal takes no provenance
  // exemption: unlike `sys_position`, this object has no legitimate seeder to
  // exempt.
  //
  // The invariant core's own resolver states from the other side, in a comment
  // (`resolve-authz-context.ts`): «Read the RUNG — never
  // `positions.includes(...)`; an ADR-0057 D4 `sys_user_position` row may spell
  // that very name.» ⚠️ That comment was there the whole time and prevented
  // nothing. This is the same sentence, on the write path, where it can refuse.
  validations: [
    {
      // `script`, not `cross_field`: one column decides it, and this variant's
      // strict shape carries no `fields`, so the violation attaches to
      // `_record`. The message names the column.
      type: 'script',
      name: 'reserved_identity_position',
      label: 'Reserved built-in identity name',
      // [ADR-0068 D2] The built-in identity names.
      description:
        'Built-in identity names are a projection with their own sources of truth. A stored '
        + 'assignment row spelling one grants nothing and misrepresents the holder, so it is refused.',
      condition: { dialect: 'cel', source: `record.position in ${reservedIdentityNamesCelList()}` },
      severity: 'error',
      message: reservedIdentityNameMessage('position'),
    },
  ],
});
