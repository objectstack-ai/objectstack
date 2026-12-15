// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where an approver's value is picked from, per approver type (#3508), as
 * plain data: the bindings, their wire projection the designer reads
 * (`xRef.sources` on `ApproverSchema.value`), and the two closed lists they
 * name. The approver vocabulary and the shapes are `./approval.zod.ts`.
 *
 * Zod-free (type-only imports of the vocabulary), so the console's first load
 * reads the projection without the approval schema
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import { BUILTIN_MEMBERSHIP_ROLES } from '../identity/membership-role';
import type { ApproverType, ApproverValueBinding } from './approval.zod';

/**
 * Org-membership tiers (`sys_member.role`) — DERIVED from
 * {@link BUILTIN_MEMBERSHIP_ROLES}, never re-spelled.
 *
 * The vocabulary is ObjectStack's own closed membership-role list (ADR-0108),
 * not "better-auth's closed set" as this comment once claimed:
 * `delegated_admin` is ObjectStack's ADR-0105 D8 addition to the column. A
 * hand-spelled copy here carried the stale three-value list, so the one tier
 * the column enforces but the copy omitted could not be authored as an
 * approver. Deriving makes the drift unrepresentable: the approver picker
 * offers exactly what `sys_member.role` stores, and the next tier addition
 * reaches this surface automatically.
 */
export const ORG_MEMBERSHIP_LEVELS = BUILTIN_MEMBERSHIP_ROLES;

/**
 * The CLOSED root set an `expression` approver may reference (#3447 P2).
 * Mirrored by `APPROVER_EXPRESSION_ROOTS` in `plugin-approvals` and the
 * `approval-expression-invalid` lint, so what lints clean is what runs.
 */
export const APPROVER_EXPRESSION_ROOTS = ['current', 'trigger', 'vars'] as const;

/**
 * The per-type value bindings. `satisfies` keeps this exhaustive: adding an
 * {@link ApproverType} member without declaring how its value is sourced is a
 * compile error, so the designer contract can never silently lag the enum.
 */
export const APPROVER_VALUE_BINDINGS = {
  user: { source: 'record', object: 'sys_user', valueField: 'id' },
  org_membership_level: { source: 'enum', values: ORG_MEMBERSHIP_LEVELS },
  // Deprecated alias — same binding as its canonical spelling so a stored
  // legacy row still renders with the right control during its window.
  role: { source: 'enum', values: ORG_MEMBERSHIP_LEVELS },
  // A catalog item, named — see the `registry` member of ApproverValueBinding.
  position: { source: 'registry', type: 'position' },
  team: { source: 'record', object: 'sys_team', valueField: 'id' },
  department: { source: 'record', object: 'sys_business_unit', valueField: 'id' },
  manager: { source: 'auto' },
  field: { source: 'trigger-field' },
  // A declared queue or an organization's `sys_queue` row, one name — see the
  // `registry-and-record` member of ApproverValueBinding.
  queue: { source: 'registry-and-record', type: 'queue', object: 'sys_queue', valueField: 'name' },
  expression: { source: 'expression', roots: APPROVER_EXPRESSION_ROOTS },
  // Nothing to pick: the engine asks each caller's standing.
  platform_admin: { source: 'auto' },
} as const satisfies Record<ApproverType, ApproverValueBinding>;

/**
 * {@link APPROVER_VALUE_BINDINGS}, projected onto the wire for the designer
 * (#3508 follow-up).
 *
 * `xRef.map` only ever said which PICKER KIND to render — a name like `'team'`
 * — and never where that picker's candidates come from. So the designer had to
 * carry its own copy of the data contract, and the first copy was wrong: every
 * directory kind was wired to `GET /api/v1/meta/:type`, the metadata registry,
 * which holds no `sys_user` / `sys_team` / `sys_business_unit` ROWS.
 * Candidates came back empty and the control degraded to a free-text box
 * (#3508).
 *
 * The cure is NOT "never the registry": it is "the source the kind's value
 * actually names". So three lookup sources reach the wire:
 *
 *   - `data` — a directory row. Query the data API for `object`, commit the
 *     row's `valueField`. `user`, `team` and `department`.
 *   - `registry` — a catalog item. List `GET /api/v1/meta/<type>` and commit
 *     the item's `name`. `position`: positions are declared metadata
 *     (ADR-0131 D2), referenced by machine name and resolved registry-first
 *     (D4). A renderer that still reads `sys_position` rows for it lists a
 *     mirror the ADR-0131 cutover retires, not the catalog.
 *   - `registry-and-data` — [ADR-0142 D6] both at once, one name: list the
 *     declared items (`GET /api/v1/meta/<type>`) AND the organization's rows
 *     of `object` (the data API), commit the `name` either way. `queue`.
 *
 * Publishing the binding closes that gap at the source: a renderer reads where
 * to look and what to commit off the schema instead of re-deriving it, and a
 * new {@link ApproverType} member cannot leave a stale mirror behind —
 * `satisfies` above already makes an undeclared member a compile error, and
 * this projection inherits that guarantee.
 *
 * Presentation stays with the renderer: which field to SHOW, whether to open a
 * people-picker, what subtitle to put under a row are objectui's calls. This
 * carries only the data contract — where the candidates live and what the
 * committed value is.
 */
export const APPROVER_VALUE_SOURCES = Object.fromEntries(
  Object.entries(APPROVER_VALUE_BINDINGS).map(([type, binding]) => [
    type,
    binding.source === 'record'
      // `data` names the DATA API, in contrast to the metadata registry the
      // designer used to query for rows — the whole point of the annotation.
      ? { source: 'data', object: binding.object, valueField: binding.valueField }
      : binding.source === 'registry'
        // `registry` names the metadata registry, for a kind whose value IS a
        // registry item's name (ADR-0131 D4).
        ? { source: 'registry', type: binding.type }
        : binding.source === 'registry-and-record'
          // [ADR-0142 D6] Both lookups, one committed name.
          ? { source: 'registry-and-data', type: binding.type, object: binding.object, valueField: binding.valueField }
          : binding.source === 'enum'
            ? { source: 'enum', values: [...binding.values] }
            : { source: binding.source },
  ]),
) as Record<
  ApproverType,
  | { source: 'data'; object: string; valueField: string }
  | { source: 'registry'; type: string }
  | { source: 'registry-and-data'; type: string; object: string; valueField: string }
  | { source: 'enum'; values: string[] }
  | { source: 'auto' | 'trigger-field' | 'expression' | 'unsupported' }
>;
