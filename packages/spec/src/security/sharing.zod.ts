// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';
import { strictObject } from '../shared/strict-object';
import { enumWithRetiredValues } from '../shared/retired-key';

/**
 * Organization-Wide Defaults (OWD)
 * The baseline security posture for an object.
 */
import { lazySchema } from '../shared/lazy-schema';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
export const OWDModel = z.enum([
  'private',               // Only owner can see
  'public_read',           // Everyone can see, owner can edit
  'public_read_write',     // Everyone can see and edit
  'controlled_by_parent'   // Access derived from parent record (Master-Detail)
]);

/**
 * Sharing Rule Type
 * How is the data shared?
 *
 * `criteria` is the single enforced rule form (field-value predicates,
 * compiled to `criteria_json` and materialised as `sys_record_share`).
 * `owner`-type rules ("share records owned by members of X") were REMOVED
 * from the authoring surface, because no executor ever ran one, and a rule that
 * validates and then silently does nothing is an authoring trap (ADR-0078). A
 * change of membership is no longer what stands in the way: it re-materialises
 * the `position`, `team` and `queue` rules it reaches, and a grant to a business
 * unit names the unit and is matched to its members at read time (ADR-0170).
 */
export const SharingRuleType = z.enum([
  'criteria',     // Based on field values (e.g. Status = 'Open')
]);

/**
 * Sharing Level
 * What access is granted?
 *
 * Both members map onto an enforced runtime behaviour: `read` widens the read
 * filter (`buildReadFilter`), `edit` additionally opens the write gate
 * (`buildWriteFilter` / `canEdit`).
 *
 * Removed (never enforced): `full`, documented as "Full Access (Transfer,
 * Share, Delete)". NO code path granted transfer, re-share, or delete because
 * of it — both enforcement sites matched `access_level in ('edit','full')`,
 * making it byte-equivalent to `edit`. An admin picking it in Setup was told
 * they had granted delete rights and had not; a level that validates and then
 * silently does nothing is an authoring trap (ADR-0078, ADR-0049) — the same
 * reason `ShareRecipientType` below dropped `guest`, and kept `queue` out until
 * its implementation landed (ADR-0142 D7).
 *
 * This is also where the industry model lands: record sharing widens WHICH
 * ROWS a principal reaches, never WHICH VERBS they may use. Salesforce sharing
 * rules stop at Read-Only / Read-Write (its Full Access is owner / hierarchy /
 * Modify All only, never grantable by a rule); Dataverse AND-s any shared
 * access right against the security role's own privilege. Delete and transfer
 * belong to ownership, the hierarchy DEPTH scopes (ADR-0057), and admin scope
 * — not to a sharing level. Re-share additionally presupposes a
 * share-administration model that does not exist yet. Reviving `full` means
 * designing a capability mask AND-ed with object CRUD, not re-adding an enum
 * member (#3865).
 */
export const SharingLevel = enumWithRetiredValues([
  'read',      // Read Only
  'edit',      // Read / Write
], {
  // The `sharing-rule-access-level-full-to-edit` conversion (ADR-0087 D2)
  // rewrote `full` at load for protocol 17's window; retired from the load
  // path at 18 (#23487), it rewrites only stored rows, so an authored `full`
  // meets this prescription instead of zod's bare "expected one of".
  full:
    "Sharing-rule `accessLevel: 'full'` was removed in @objectstack/spec 18 (ADR-0087 D2) — it never granted "
    + "more than `edit`: no code path gave transfer, re-share or delete because of it, and the loader rewrote it "
    + "to `edit` until this release. Use `accessLevel: 'edit'`. Change the value; the access it grants is "
    + 'unchanged. A sharing rule grants read or edit; delete and transfer come from object permissions and '
    + 'ownership. '
    + 'Run `os migrate meta --from 16` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
});

/**
 * Recipient Type
 * Who receives the access?
 *
 * Every member maps 1:1 onto a runtime recipient expansion
 * (`plugin-sharing` `expandRecipient`) — this enum is the authorable subset of
 * the runtime `SharingRuleRecipientType` contract:
 * - `user` — a single user id.
 * - `team` — every member of a `sys_team` (flat collaboration grouping;
 *   ADR-0090 D3 renamed the pre-D3 `group` vocabulary to `team`).
 * - `position` — every holder of a position (flat; ADR-0090 D3). With
 *   `withinRecordCompany` (ADR-0117 D6), of those holders the ones whose post
 *   covers the company of each matched record, decided per record.
 * - `unit_and_subordinates` — a business unit plus every descendant unit's
 *   members (ADR-0057 D5 subtree widening).
 * - `business_unit` — exactly one business unit's members (no subtree).
 * - `queue` — every member of an ownership queue (ADR-0142 D7), named by its
 *   machine name: a declared queue (`QueueSchema`) or an organization's
 *   `sys_queue` row. Expanded rule-wide through the queue service, the one
 *   expander every queue consumer reads, and re-materialised when the
 *   queue's membership moves (a `sys_queue_member` write, or a write to a
 *   membership table one of its members reads). It shares the rule's
 *   criteria records with the queue's people; it does NOT confer the
 *   sitting-record access a queue's members have on the records whose
 *   `queue` column names it — that is the owner match's own path.
 * - `field` — the RECORD-RELATIVE recipient (maintainer ruling 2026-09-02,
 *   #14103): `value` names a user-typed field ON THE RECORD, and each record
 *   the rule's criteria match is shared with the user or users that column
 *   names. A field with `multiple: true` shares with every user it names; an
 *   empty column shares with nobody (fail-closed — never a match-all
 *   principal). Unlike every member above, which resolves ONCE PER RULE, a
 *   `field` recipient expands ONCE PER MATCHED RECORD, and its grants
 *   re-materialise when the record's own write changes that column. That
 *   executor half landed as #15072 (`plugin-sharing`): the declared-rule
 *   bootstrap's `mapRecipientType` maps `field` through, and
 *   `SharingRuleService.expandRecipientForRecord` reads the named column on
 *   each matched record — never rule-wide, and never wider than the column.
 *   With `expandAs` ({@link SharingRuleExpandAs}) the field names a BUSINESS
 *   UNIT instead of a user, and the record is shared with that unit, or with it
 *   and the units below it (ADR-0169 D1, ADR-0172). It is declared and never
 *   inferred from the field: without the key a field that holds a unit is
 *   refused as a recipient, and is not read as a user.
 *
 * ⛔ No `manager` member (same ruling). "Share with the owner's manager" is
 * authored as a user field the application stores on the record — a snapshot
 * or kept in sync, the application's explicit choice — plus a `field`
 * recipient naming it. A `manager` member would walk `sys_user.manager_id`
 * from the matched record, re-introducing the obligation that removed the
 * `owner` recipient type: a change in the graph (someone's manager changes)
 * would have to re-materialise every row that ever pointed at the old
 * manager, from a `sys_user` write the record materialiser never sees. With
 * `field` the recipient stays visible on the record and re-materialisation
 * rides the record's own writes.
 *
 * Removed (never enforced): `group` (renamed → `team`) and `guest` — anonymous
 * access is served by the public-form grant and share links, not sharing rules;
 * a guest recipient that silently no-ops is an authoring trap (ADR-0078). The
 * authorable enum and the runtime `SharingRuleRecipientType` union are the same
 * seven members since `queue` was re-admitted with its implementation
 * (ADR-0142 D7).
 */
export const ShareRecipientType = z.enum([
  'user',
  'team',
  'position',
  'unit_and_subordinates',
  'business_unit',
  'queue',
  'field',
]);

/**
 * [ADR-0169 D1, ADR-0172 D1] What the field of a `type: 'field'` recipient names
 * when it names no user: a business unit, and how far below it the rule reaches.
 * Each value is the rule-wide recipient type of the same word, so a record is
 * shared as a rule naming that unit would share it.
 *
 * - `business_unit` — the members of the unit the record names.
 * - `unit_and_subordinates` — those, and the members of every unit below it.
 *
 * ⛔ A value joins this list with the executor that serves it, never before.
 */
export const SharingRuleExpandAs = z.enum(['business_unit', 'unit_and_subordinates']);

/**
 * Base Sharing Rule
 * Common metadata for all sharing strategies.
 *
 * `.strict()` + the error map ride into every `.extend()`ed variant
 * (zod carries the catchall and error through extension), so the
 * criteria rule below inherits both.
 */
const BaseSharingRuleSchema = strictObject(
  {
    surface: 'this sharing rule',
    // The strict error map rides `.extend()` into `CriteriaSharingRuleSchema`,
    // which is the ONLY surface anything parses (`SharingRuleSchema` IS that
    // extension; this base is module-private). Its two extension keys are named
    // here so the suggestion pool on the extended surface is complete, and so
    // the `criteria`/`filter`/`when` → `condition` aliases below point at a key
    // the shape that actually runs them accepts. Before #5593 that was implicit
    // in a hand-transcribed `SHARING_RULE_KEYS` array which quietly listed both
    // the base's keys and the extension's; `extraKeys` is where that legitimate
    // content goes now that the base's own keys come from `.shape`.
    extraKeys: ['type', 'condition'],
    aliases: {
      // The runtime/persisted rule row spells the compiled predicate `criteria`
      // (`criteria_json`); the authored key is the CEL `condition` (#3896).
      criteria: 'condition',
      filter: 'condition',
      when: 'condition',
      access: 'accessLevel',
      level: 'accessLevel',
      recipient: 'sharedWith',
      sharewith: 'sharedWith',
      sharedto: 'sharedWith',
      enabled: 'active',
    },
    guidance: {
      ownedBy:
        '`ownedBy` belongs to the removed `owner`-type sharing rule, which no executor ever ran, so it was ' +
        'removed from the authoring surface (ADR-0078). Only `criteria` rules are authorable. To share each ' +
        "record with the business unit it belongs to, name the record's own unit field: " +
        "`sharedWith: { type: 'field', value: 'owning_unit', expandAs: 'business_unit' }`. Access that follows " +
        'the owner of a record is a business-unit depth scope of a permission set (ADR-0057).',
    },
    history:
      'Until this shape was closed, these were dropped silently — the rule still parsed, so a share the ' +
      'author intended was never materialised (or a constraint never applied).',
  },
  {
  // Identification
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Unique rule name (snake_case)'),
  label: z.string().optional().describe('Human-readable label'),
  description: z.string().optional().describe('Administrative notes'),

  // Scope
  object: z.string().describe('Target Object Name'),
  active: z.boolean().default(true),

  // Access
  accessLevel: SharingLevel.default('read'),

  // Recipient (Whom to share with)
  sharedWith: strictObject(
  {
    surface: 'this sharing-rule recipient',
    aliases: { id: 'value', target: 'value' },
    guidance: {
      resolveAs:
        '`resolveAs` belongs to the approver of an approval step, not to a sharing rule. The key here is ' +
        "`expandAs`: with `type: 'field'` it says that the field names a business unit, and how far the rule " +
        "reaches (`expandAs: 'business_unit'` or `expandAs: 'unit_and_subordinates'`).",
    },
    history:
      'Until this shape was closed, these were dropped silently — the recipient still parsed, so the ' +
      'grant could land on the wrong principal without a diagnostic.',
  },
  {
    type: ShareRecipientType,
    value: z.string().describe(
      'The recipient principal: the id or code of the user / team / position / business unit, the machine ' +
      'name of a queue — or, for ' +
      "`type: 'field'`, the snake_case name of a field on the record: a user-typed one whose value names the " +
      'user or users to share each matched record with, or, with `expandAs`, one that names a business unit',
    ),
    expandAs: SharingRuleExpandAs.optional().describe(
      "Only with `type: 'field'`: the field names a business unit, and each matched record is shared with the " +
      'members of that unit (`business_unit`), or of it and every unit below it (`unit_and_subordinates`). ' +
      'The field is a single lookup or master-detail to `sys_business_unit` that the application declares. ' +
      'Without this key the field names users',
    ),
    withinRecordCompany: z.boolean().optional().describe(
      "Only with `type: 'position'`. `true` shares each matched record only with the holders of the position " +
      'whose post covers the company the record is marked with: a post in that company or one of its departments, ' +
      'or above it, the top of the group included, and not a post in a company nested below it. A record marked ' +
      'with no company goes to the holders at the top of the group, and to nobody where no unit stands above the ' +
      'companies. Off by default: every holder of the position, whatever company they work in. It changes nothing ' +
      'in an organization with fewer than two companies. It chooses whom this rule shares with and takes no ' +
      'access away that comes from anywhere else',
    ),
  }).superRefine((recipient, ctx) => {
    // [ADR-0169 D1] Beside any other type the key would say nothing: those name
    // their recipient themselves. Refused, not ignored (ADR-0078).
    if (recipient.expandAs !== undefined && recipient.type !== 'field') {
      const unit = recipient.type === 'business_unit' || recipient.type === 'unit_and_subordinates';
      ctx.addIssue({
        code: 'custom',
        path: ['expandAs'],
        message:
          `\`sharedWith.expandAs\` belongs to \`type: 'field'\` alone (got type '${recipient.type}'). It says what the ` +
          'named field of the record holds. ' +
          (unit
            ? 'This rule names its business unit itself, and `type` already says how far it reaches: delete the key.'
            : "Delete the key, or name the record's business-unit field: " +
              "`{ type: 'field', value: 'owning_unit', expandAs: 'business_unit' }`."),
      });
    }
    // [ADR-0117 D6, the note of 2026-12-27] The option reads the unit a post is
    // held at, and only a position is held at one. Everywhere else it would say
    // something the rule does not do, so it is refused, `false` included: the key
    // has no meaning there.
    if (recipient.withinRecordCompany !== undefined && recipient.type !== 'position') {
      ctx.addIssue({
        code: 'custom',
        path: ['withinRecordCompany'],
        message:
          `\`sharedWith.withinRecordCompany\` works only when \`type\` is 'position' (got '${recipient.type}'). ` +
          'It picks the holders of a position by the business unit their post is held at, and no other recipient ' +
          'has such a post. Remove the key, or share with a position.',
      });
    }
    // [#14103] A `field` recipient's `value` is a FIELD NAME, not a principal id,
    // so it has a grammar the other members' opaque ids do not: the machine-name
    // shape every `FieldSchema.name` carries. Refusing here, at authoring, keeps
    // two traps out of the executor: an empty name (a rule naming no column would
    // be skipped at seed — the silent under-share this file's history keeps
    // closing, ADR-0078) and a dotted path (`owner.manager_id` is a graph walk
    // spelled as a value — exactly what the ruling's ⛔ on a `manager` member
    // refuses). Scoped to `field`, so nothing that parsed before parses
    // differently: the other members' `value` stays the opaque string it was.
    //
    // [ADR-0142 D7] A `queue` recipient's `value` is a queue MACHINE NAME — the
    // one name the queue is referenced by everywhere (D1) — so it carries the
    // same snake_case grammar. A queue id or label would resolve nowhere and
    // share with nobody.
    if (recipient.type === 'queue') {
      if (!/^[a-z][a-z0-9_]*$/.test(recipient.value)) {
        ctx.addIssue({
          code: 'custom',
          path: ['value'],
          message:
            `\`sharedWith.value\` must name a queue by its machine name when \`type\` is 'queue' ` +
            `(got ${JSON.stringify(recipient.value)}). A queue name is snake_case (\`support_intake\`): ` +
            "the name a stack's `queues` entry declares or an organization's `sys_queue` row carries.",
        });
      }
      return;
    }
    if (recipient.type !== 'field') return;
    if (!/^[a-z_][a-z0-9_]*$/.test(recipient.value)) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message:
          `\`sharedWith.value\` must name a ${recipient.expandAs === undefined ? 'user-typed' : 'business-unit'} field ` +
          `on the record when \`type\` is 'field' (got ${JSON.stringify(recipient.value)}). ` +
          (recipient.expandAs === undefined
            ? 'A field name is snake_case (`assignees`, `manager_user`) — not a principal id and not a dotted ' +
              'path: the recipient is read from that one column on each matched record, never walked from it. ' +
              "To share with the owner's manager, store the manager in a user field on the record and name that field."
            : 'A field name is snake_case (`owning_unit`) — not the id of a business unit and not a dotted path: the unit ' +
              'is read from that one column on each matched record. To share with one unit that is the same for every ' +
              "record, name it in `value` with `type: 'business_unit'` and no `expandAs`."),
      });
    }
  }).describe(
    'The recipient of the shared access: a principal resolved once per rule, or — `type: field` — the ' +
    'user or users, or with `expandAs` the business unit, named by a field on each matched record',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  //
  // [#6245] Declared for the reason `webhook.zod.ts` states for its own spread:
  // BOTH metadata load paths call `applyProtection` on EVERY type, so a
  // package-loaded sharing rule already carries these keys by the time anything
  // re-parses it. This shape is `.strict()`, so until now that stamped envelope
  // was not merely dropped — it was REJECTED, which stayed invisible only
  // because the type resolved no schema at the overlay door and nothing parsed
  // it there. #6245 binds that door, so declaring the envelope is what keeps
  // the new 422 aimed at malformed AUTHOR input instead of at the runtime's own
  // stamp. `metadata-type-schemas.test.ts` names this failure exactly ("is
  // strict and does not declare the ADR-0010 envelope, so `applyProtection`
  // output fails to parse — a hard 422 on the overlay path") and prescribes
  // this spread as the fix.
  ...MetadataProtectionFields,
});

/**
 * 1. Criteria-Based Sharing Rule
 * Share records that meet specific field criteria.
 */
export const CriteriaSharingRuleSchema = lazySchema(() => BaseSharingRuleSchema.extend({
  type: z.literal('criteria'),
  condition: EvaluatedExpressionInputSchema.describe('Predicate (CEL). e.g. P`record.department == "Sales"`'),
}));

/**
 * Master Sharing Rule Schema
 *
 * ADR-0058 D3 — closes #1887. The CEL `condition` of a criteria-based rule is
 * COMPILED to the runtime `criteria_json` FilterCondition by the canonical
 * `@objectstack/formula` compiler at seed / `defineRule` time, and ENFORCED:
 * records matching the criteria materialise `sys_record_share` grants for the
 * resolved recipients. Supported recipients: `user` / `team` / `position` /
 * `unit_and_subordinates` / `business_unit` (ADR-0057 D5; ADR-0090 D3) / `queue`
 * (ADR-0142 D7) — every
 * authorable recipient expands at runtime (`plugin-sharing` `expandRecipient`)
 * — plus `field`, the record-relative recipient (#14103): resolved per matched
 * record from a user-typed column on it. Its services half, #15072, landed:
 * `expandRecipientForRecord` resolves it per record, so a `field` rule seeds
 * at bootstrap like any other instead of being skipped there. With `expandAs`
 * that column names a business unit, and the grant is one row that names the
 * unit (ADR-0172).
 *
 * The whole authorable surface is enforced — nothing here validates and then
 * silently does nothing (ADR-0078). Removed to keep it that way: `owner`-type
 * rules (`ownedBy` — no executor ever ran one; membership itself is followed
 * today, see {@link SharingRuleType}) and the `group` / `guest`
 * recipients (`group` renamed → `team`; anonymous access is the public-form
 * grant / share-link surface). A `condition` the compiler cannot lower
 * (functions, cross-object traversal) is skipped and logged — never seeded as
 * a permissive match-all (ADR-0049).
 *
 * That last sentence is a claim about the RUNTIME, not merely about this
 * schema, and #3896 found the two entries that were not holding it up: the
 * REST `POST {basePath}/sharing/rules` → `SharingRuleService.defineRule` path
 * (which plucks a body rather than parsing it here, so a missing or misspelled
 * `criteria` became `criteria_json: null` → the empty filter → every record of
 * the object), and a direct `sys_sharing_rule` insert, which is what authoring
 * a rule in Setup issues. Both now reject a match-all criteria, and the
 * evaluator treats one as matching NOTHING — see `plugin-sharing`'s
 * `rule-criteria.ts`. Anything added to this surface owes the same check: an
 * authoring shape is only as safe as the least-validating path that writes it.
 *
 * Kept as the `SharingRuleType`-discriminated form so a future enforced rule
 * type (e.g. an owner-based one) re-joins as a union member.
 */
export const SharingRuleSchema = CriteriaSharingRuleSchema;

export type SharingRule = z.input<typeof SharingRuleSchema>;
/** Post-parse shape of {@link SharingRule} — defaults applied, transforms run (ADR-0122). */
export type SharingRuleParsed = z.infer<typeof SharingRuleSchema>;
export type CriteriaSharingRule = z.input<typeof CriteriaSharingRuleSchema>;
/** Post-parse shape of {@link CriteriaSharingRule} — defaults applied, transforms run (ADR-0122). */
export type CriteriaSharingRuleParsed = z.infer<typeof CriteriaSharingRuleSchema>;
export type OWDModel = z.input<typeof OWDModel>;
export type ShareRecipientType = z.input<typeof ShareRecipientType>;
export type SharingRuleExpandAs = z.input<typeof SharingRuleExpandAs>;
export type SharingLevel = z.input<typeof SharingLevel>;
export type SharingRuleType = z.input<typeof SharingRuleType>;

/**
 * Type-safe factory for a record sharing rule. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: SharingRule` literal.
 */
export function defineSharingRule(config: z.input<typeof SharingRuleSchema>): SharingRuleParsed {
  return SharingRuleSchema.parse(config);
}
