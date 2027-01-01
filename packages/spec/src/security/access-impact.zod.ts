// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] The access-impact door's contract — what
 * `POST /api/v1/security/access-impact` takes and answers.
 *
 * Before an access change is saved, Setup asks who actually loses or gains
 * what. Access is a union: a set taken off a position still reaches a person
 * who holds it through another position, a personal exception or the member
 * baseline, and a field one set hides stays readable through a set that says
 * readable. The door answers per person, before and after, with the sources
 * that still give what the change touches.
 *
 * The request names exactly ONE proposed change, none of it saved:
 *
 *  - `positionExtension` — a proposed `position_extension` body for an
 *    installed app's position (`PositionExtensionSchema`);
 *  - `permissionSet` — an installed app's permission set as edited, WHOLE:
 *    `content` is the body the adjustment door takes as `permissionSet`
 *    (`PermissionSetAdjustmentContentSchema`);
 *  - `sharingModel` — a proposed default visibility for an installed app's
 *    object (`null`: the app's value), as the object default visibility door
 *    takes it.
 *
 * The door writes nothing: no metadata row, no history row, no cache entry.
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { PositionExtensionSchema } from '../identity/position-extension.zod';
import { CUSTOM_SHARING_MODELS } from '../data/field-customization';
import { PermissionSetAdjustmentContentSchema } from './set-adjustment-door.zod';

/** The page size the door answers when the request names none. */
export const ACCESS_IMPACT_DEFAULT_LIMIT = 50;
/** The largest page the door answers. */
export const ACCESS_IMPACT_MAX_LIMIT = 200;

/** The three kinds of proposed change, one per request. */
export const ACCESS_IMPACT_CHANGE_KINDS = Object.freeze(['position_extension', 'permission_set', 'sharing_model'] as const);

/**
 * The linkage notices, each a code the console translates, with parameters:
 *
 *  - `sharing_rule_without_read` — a declared sharing rule shares the object
 *    to a position some of whose members lose object-level read, so the rule
 *    no longer shows them anything (`rule`, `object`, `position`, `people`);
 *  - `delegated_admin_assignable` — a delegated administrator's scope may
 *    hand the set out (`permissionSet`, `scopes`);
 *  - `external_member_holders` — members outside the organization hold the
 *    set through a position (`permissionSet`, `positions`);
 *  - `app_still_shown` — the change hides an app, and another set the person
 *    holds still shows it (`app`, `permissionSets`, `people`);
 *  - `added_set_not_found` — a set the proposal adds resolves nothing
 *    (`permissionSet`, `package`);
 *  - `record_rule_limits_records` — a row-level rule now applies to an object
 *    these people read without one, so they may see fewer of its records
 *    (`object`, or `*` as in `recordRules`: only where nothing but rules
 *    written for every object limits them there, before and after;
 *    `permissionSets`, the sets whose rules apply; `people`);
 *  - `record_rule_lifted` — the reverse: the only row-level rules on an object
 *    these people read no longer apply, so they may see more of its records
 *    (the same parameters);
 *  - `record_rules_changed` — row-level rules on an object these people read
 *    give way to others or to fewer of them. Rules are alternatives, so they may
 *    no longer see records only the old rules matched (`object`, or `*` as
 *    above; `permissionSets`, the sets whose rules come or go; `people`).
 */
export const ACCESS_IMPACT_NOTICE_CODES = Object.freeze([
  'sharing_rule_without_read',
  'delegated_admin_assignable',
  'external_member_holders',
  'app_still_shown',
  'added_set_not_found',
  'record_rule_limits_records',
  'record_rule_lifted',
  'record_rules_changed',
] as const);

/** The page a request asks for: `limit` people after `offset`. */
const PAGE = {
  limit: z.number().int().min(1).max(ACCESS_IMPACT_MAX_LIMIT).optional().describe('How many people the page lists (default 50)'),
  offset: z.number().int().min(0).optional().describe('How many people the page skips'),
};

/**
 * The body of `POST /security/access-impact`: exactly one proposed change —
 * one of three closed shapes, so a body naming two changes, or none, matches
 * none of them — and the page.
 */
export const AccessImpactRequestSchema = lazySchema(() => z.union([
  z.object({
    positionExtension: PositionExtensionSchema.describe(
      'A proposed position_extension body for an installed app\'s position; `extend` names the position',
    ),
    ...PAGE,
  }).strict(),
  z.object({
    permissionSet: z.object({
      name: z.string().min(1).describe('The installed app\'s permission set'),
      package: z.string().min(1).optional().describe('The package that ships it, when two packages ship one name'),
      content: PermissionSetAdjustmentContentSchema.describe('The set\'s adjustable content as edited, whole — the adjustment door\'s `permissionSet` body'),
    }).strict().describe('An installed app\'s permission set as edited, whole'),
    ...PAGE,
  }).strict(),
  z.object({
    sharingModel: z.object({
      object: z.string().min(1).describe('The installed app\'s object'),
      sharingModel: z.enum(CUSTOM_SHARING_MODELS).nullable().describe('The proposed default visibility; null: the app\'s value'),
    }).strict().describe('A proposed default visibility for an installed app\'s object'),
    ...PAGE,
  }).strict(),
]).describe('A proposed access change, not saved — exactly one of positionExtension, permissionSet or sharingModel — and the page of people to answer'));

export type AccessImpactRequest = z.input<typeof AccessImpactRequestSchema>;
/** Post-parse shape of {@link AccessImpactRequest} (ADR-0122). */
export type AccessImpactRequestParsed = z.infer<typeof AccessImpactRequestSchema>;

/**
 * Which records of the object a person reads and which they change, before
 * their own shares and record scopes:
 *
 * | value | reads | changes |
 * |---|---|---|
 * | `private` | their own | their own |
 * | `company_read` | their companies' | their own |
 * | `company_read_write` | their companies' | their companies' |
 * | `read` | all | their own |
 * | `read_company_write` | all | their companies' |
 * | `public` | all | all |
 */
const RECORD_VISIBILITY = z.enum(['private', 'company_read', 'company_read_write', 'read', 'read_company_write', 'public']);

/**
 * What a person loses or gains: object cells, field cells, apps, feature
 * permissions, record visibility, and the objects whose row-level rules change
 * so that they may see fewer (lost) or more (gained) records.
 */
export const AccessImpactDeltaSchema = lazySchema(() => z.object({
  objects: z.array(z.object({
    object: z.string(),
    cells: z.array(z.string()).describe('The object-permission bits, e.g. `allowRead`, `allowEdit`'),
  }).strict()),
  fields: z.array(z.object({
    field: z.string().describe('`object.field`'),
    cells: z.array(z.enum(['readable', 'editable'])),
    overriding: z.array(z.string()).optional().describe(
      'For a gained cell: the held sets whose own entry closes the field, which the change outvotes',
    ),
  }).strict()),
  apps: z.array(z.object({
    app: z.string(),
    from: z.string().nullable().describe('The app\'s visibility before the change (null: no set names it)'),
    to: z.string().nullable().describe('The app\'s visibility after it (null: no set names it)'),
  }).strict()),
  systemPermissions: z.array(z.string()),
  records: z.array(z.object({
    object: z.string(),
    from: RECORD_VISIBILITY,
    to: RECORD_VISIBILITY,
  }).strict()).describe(
    'The record baseline the person meets on the object, for a default visibility change: what the value gives this '
    + 'person. For a person in no company "own company" adds nothing: `company_read` and `company_read_write` read as '
    + '`private`, `public_read_company_write` as `read`. Where the organization has fewer than two companies it is '
    + 'everyone. A change that lets them read fewer records and change more, or the reverse, '
    + 'stands under both `lost` and `gained`, the same entry twice',
  ),
  recordRules: z.array(z.object({
    object: z.string().describe(
      'The object, or `*` where nothing but rules written for every object limits the person, before the change and '
      + 'after it. An object with a rule or a default row scope of its own is named, also when the rule that starts or '
      + 'stops applying is written for every object, so a named object can stand beside `*`',
    ),
    permissionSets: z.array(z.string()).describe('The sets whose row-level rules start or stop applying'),
  }).strict()).optional().describe(
    'Objects the person reads before and after the change, and whose row-level rules it changes. Rules are alternatives: '
    + 'a record matching any of them shows. Under `lost`: the first rule starts to apply, or one that applied is gone '
    + 'while others stay, so they may see fewer records. Under `gained`: the last rule stops applying, or one more '
    + 'arrives beside others, so they may see more. One rule in place of another stands under both. The rules are not '
    + 'evaluated, so no record count is given. Absent: none',
  ),
}).strict().describe('What one person loses or gains'));

export type AccessImpactDelta = z.input<typeof AccessImpactDeltaSchema>;
/** Post-parse shape of {@link AccessImpactDelta} (ADR-0122). */
export type AccessImpactDeltaParsed = z.infer<typeof AccessImpactDeltaSchema>;

/** Where a held set comes from. */
export const AccessImpactSourceSchema = lazySchema(() => z.object({
  kind: z.enum(['position', 'direct', 'baseline', 'derived']).describe(
    '`position`: a held position distributes it; `direct`: the person\'s own grant (a personal exception); '
    + '`baseline`: the everyone baseline every member holds; `derived`: the person\'s standing confers it',
  ),
  position: z.string().optional().describe('For `position`: the position'),
}).strict());

export type AccessImpactSource = z.input<typeof AccessImpactSourceSchema>;
/** Post-parse shape of {@link AccessImpactSource} (ADR-0122). */
export type AccessImpactSourceParsed = z.infer<typeof AccessImpactSourceSchema>;

/** One person's answer. */
export const AccessImpactPersonSchema = lazySchema(() => z.object({
  userId: z.string(),
  name: z.string().optional(),
  email: z.string().optional(),
  changed: z.boolean().describe('The change takes something away or gives something'),
  lost: AccessImpactDeltaSchema,
  gained: AccessImpactDeltaSchema,
  remaining: z.array(z.object({
    permissionSet: z.string(),
    source: AccessImpactSourceSchema,
    objects: z.array(z.object({ object: z.string(), cells: z.array(z.string()) }).strict()),
    fields: z.array(z.object({ field: z.string(), cells: z.array(z.enum(['readable', 'editable'])) }).strict()),
    apps: z.array(z.string()),
    systemPermissions: z.array(z.string()),
  }).strict()).describe('Every other source that still gives what the change touches, with what it gives'),
}).strict());

export type AccessImpactPerson = z.input<typeof AccessImpactPersonSchema>;
/** Post-parse shape of {@link AccessImpactPerson} (ADR-0122). */
export type AccessImpactPersonParsed = z.infer<typeof AccessImpactPersonSchema>;

/** The answer of `POST /security/access-impact`. */
export const AccessImpactAnswerSchema = lazySchema(() => z.object({
  change: z.object({
    kind: z.enum(ACCESS_IMPACT_CHANGE_KINDS),
    target: z.string().describe('The position, permission set or object the change is to'),
    package: z.string().optional().describe('The installed app package that ships it'),
    permissionSetsRemoved: z.array(z.string()).optional().describe('position_extension: the sets the position stops distributing'),
    permissionSetsAdded: z.array(z.string()).optional().describe('position_extension: the sets the position starts distributing'),
  }).strict(),
  total: z.number().int().nonnegative().describe('How many people the change takes something from or gives something to'),
  counts: z.object({
    holders: z.number().int().nonnegative().describe('The people the change reaches: every holder of the position or the set, or every member who reads the object'),
    unchanged: z.number().int().nonnegative().describe('Holders the change leaves exactly as they are'),
    unchangedStillAllowed: z.number().int().nonnegative().describe(
      'Unchanged holders who still hold something the change takes from the changed source, through another source; a subset of `unchanged`',
    ),
    changedStillAllowed: z.number().int().nonnegative().describe(
      'Changed holders who keep part or all of what the change takes from the changed source, through another source; a subset of `total`',
    ),
  }).strict(),
  people: z.array(AccessImpactPersonSchema).describe('The page: the people changed first, then the unchanged, each in name order'),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  truncated: z.boolean().describe('The page does not list every holder: ask the next page with `offset`'),
  holdersComplete: z.boolean().describe('Every holder was read; false when the holder read stopped at its ceiling, so the counts are a floor'),
  notices: z.array(z.object({
    code: z.enum(ACCESS_IMPACT_NOTICE_CODES),
    params: z.record(z.string(), z.unknown()),
  }).strict()),
  rowLevelRules: z.object({
    permissionSets: z.array(z.string()).describe('The sets the change touches that carry row-level rules; this answer does not evaluate which records they match'),
  }).strict(),
}).strict().describe('Who a proposed access change takes something from or gives something to, per person'));

export type AccessImpactAnswer = z.input<typeof AccessImpactAnswerSchema>;
/** Post-parse shape of {@link AccessImpactAnswer} (ADR-0122). */
export type AccessImpactAnswerParsed = z.infer<typeof AccessImpactAnswerSchema>;
