// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The permission-set adjustment door's contract — what
 * `PUT /api/v1/security/permission-sets/:name/adjustment` takes and answers.
 *
 * An administrator edits an installed app's permission set as a whole set,
 * cell by cell, and sends the EDITED WHOLE CONTENT here. The server reads the
 * app's own set, works out which cells differ, and stores only those as the
 * set's `permission_extension` row in the app's paired `.custom` package
 * (`PermissionExtensionSchema`). It never takes a difference a client
 * computed.
 *
 *  - A cell whose value the request changes to the app's is not stored: that
 *    restores the one cell. A request that changes some cell of the set in
 *    force keeps every stored cell it leaves alone, equal to the app's value
 *    or not.
 *  - An entry the app's set does not carry is the adjustment's own, and the
 *    set reads as the edit after the save: such an entry stores a cell the
 *    edit closes that the set would otherwise give, and a cell it opens that
 *    the set would otherwise not give, and a field entry spells each cell whose default (`readable: true`, `editable: false`) is not what
 *    the edit says, equal to the app's value or not. Left out of the edit, the
 *    entry goes with its stored cells, and every other stored cell stays.
 *  - Content equal to the app's whole set deletes the row with every cell in
 *    it (restore all). Content equal to the set in force, sent without
 *    `acknowledge`, removes the stored cells equal to the app's value that the
 *    set reads the same without, and keeps the others (clean-up). On an entry
 *    the app's set carries, no request names one stored cell equal to the
 *    app's value: its value is the same with the stored cell and without it.
 *  - A change that gives the set's holders more than they have now is a
 *    WIDENING: it is saved only with `confirmWidening: true`. Without it the
 *    door answers `400 VALIDATION_FAILED` naming `confirmWidening`, lists the
 *    widened cells and the holder notes, and writes nothing.
 *  - Refused with a reason, nothing written: a cell the set's own shape check
 *    refuses once composed (edit without read), an entry for a platform object
 *    the app's set does not carry, and, on a set bound to the `everyone` or
 *    `guest` audience or requested by name by a guest door, a composed set
 *    carrying a bit that audience may not hold.
 *  - Refused `400 VALIDATION_FAILED`, nothing written, before any widening
 *    is confirmed: an adjustment that leaves the set above the agent ceiling
 *    while an AI service account holds it (ADR-0151 D3), each breaching item
 *    named in `fields`. A confirmation does not lift it.
 *  - `?dryRun=true` answers the same without writing, a widening included.
 *  - `acknowledge: true` keeps the adjustment as it is after an app upgrade
 *    (ruling 7910347415): the content sent is the set as it is in force, the
 *    door writes the stored row again as it is (a cell that now equals the
 *    app's value included) and only re-stamps its `basedOn` with the app's
 *    current version. Content that differs from the set in force, or a set
 *    with no readable adjustment, is refused `400 VALIDATION_FAILED` naming
 *    `acknowledge`, nothing written.
 *
 * Every save leaves a version in the row's history, with the caller and the
 * `note`.
 */

import { z } from 'zod';
import { RuntimeAuthoringIssueSchema } from '../api/protocol.zod';
import { lazySchema } from '../shared/lazy-schema';
import { PermissionExtensionSchema } from './permission-extension.zod';

/** The tab visibilities a permission set names, narrowest first (the merge rank). */
const TAB_VISIBILITY = z.enum(['hidden', 'default_off', 'visible', 'default_on']);

/**
 * The edited content of a permission set: its four adjustable maps, WHOLE.
 * Every entry the app's set carries is sent, with its cells as the
 * administrator wants them; a cell left out of an object or field entry is
 * the permission set's own default (`false`, `readable: true`). Every other
 * key of the set (its name, labels and the rest) is the app's, and is not
 * sent.
 */
export const PermissionSetAdjustmentContentSchema = lazySchema(() => z.object({
  objects: z.record(z.string().min(1), z.record(z.string(), z.unknown())).optional().describe(
    'Per object, the entry as edited — the cells of `ObjectPermissionSchema`',
  ),
  fields: z.record(z.string().min(1), z.record(z.string(), z.unknown())).optional().describe(
    'Per `object.field`, the entry as edited — `readable` and `editable`',
  ),
  systemPermissions: z.array(z.string().min(1)).optional().describe('The feature permissions the edited set holds — the whole list'),
  tabPermissions: z.record(z.string().min(1), TAB_VISIBILITY).optional().describe('Per app, the visibility as edited'),
}).strict().describe('The adjustable content of a permission set as the administrator edited it, whole'));

export type PermissionSetAdjustmentContent = z.input<typeof PermissionSetAdjustmentContentSchema>;
/** Post-parse shape of {@link PermissionSetAdjustmentContent} (ADR-0122). */
export type PermissionSetAdjustmentContentParsed = z.infer<typeof PermissionSetAdjustmentContentSchema>;

/** The body of `PUT /security/permission-sets/:name/adjustment`. */
export const PermissionSetAdjustmentRequestSchema = lazySchema(() => z.object({
  permissionSet: PermissionSetAdjustmentContentSchema,
  confirmWidening: z.boolean().optional().describe(
    'Confirms a change that gives the set\'s holders more than they have now; required for one',
  ),
  note: z.string().max(2000).optional().describe('Why the change was made — kept with the version in the row\'s history'),
  acknowledge: z.literal(true).optional().describe(
    'Keeps the adjustment after an app upgrade: `permissionSet` is the set as it is in force, no cell changes, and the row\'s `basedOn` is re-stamped with the app\'s current version',
  ),
}).strict().describe('An edited permission set, sent whole to the adjustment door'));

export type PermissionSetAdjustmentRequest = z.input<typeof PermissionSetAdjustmentRequestSchema>;
/** Post-parse shape of {@link PermissionSetAdjustmentRequest} (ADR-0122). */
export type PermissionSetAdjustmentRequestParsed = z.infer<typeof PermissionSetAdjustmentRequestSchema>;

/** The kinds of cell a permission set carries. */
const CELL_KIND = z.enum(['object', 'field', 'systemPermission', 'tab']);

/** One cell of the composed set and where its value comes from. */
export const PermissionSetAdjustmentCellSchema = lazySchema(() => z.object({
  kind: CELL_KIND.describe('`object` / `field`: a cell of an `objects` / `fields` entry; `systemPermission`: one name; `tab`: one app'),
  target: z.string().describe('The object, the `object.field` key, the feature permission or the app'),
  cell: z.string().optional().describe('The entry key for `object` and `field` cells'),
  source: z.enum(['app', 'adjusted', 'added']).describe(
    '`app`: the app\'s value; `adjusted`: the customer changed the app\'s value; `added`: the app has no such cell',
  ),
  value: z.unknown().describe('The value in force; for a feature permission, whether the set holds it'),
  appValue: z.unknown().optional().describe('The app\'s value, for an `adjusted` cell'),
}).strict().describe('One cell of a composed permission set and its source'));

export type PermissionSetAdjustmentCell = z.input<typeof PermissionSetAdjustmentCellSchema>;
/** Post-parse shape of {@link PermissionSetAdjustmentCell} (ADR-0122). */
export type PermissionSetAdjustmentCellParsed = z.infer<typeof PermissionSetAdjustmentCellSchema>;

/** One cell a request changes from the value in force. */
export const PermissionSetAdjustmentChangeSchema = lazySchema(() => z.object({
  kind: CELL_KIND,
  target: z.string(),
  cell: z.string().optional(),
  from: z.unknown().describe('The value in force before the change (absent: no such cell)'),
  to: z.unknown().describe('The value after it (absent: no such cell)'),
}).strict().describe('A cell a request changes, from the value in force to the requested value'));

export type PermissionSetAdjustmentChange = z.input<typeof PermissionSetAdjustmentChangeSchema>;
/** Post-parse shape of {@link PermissionSetAdjustmentChange} (ADR-0122). */
export type PermissionSetAdjustmentChangeParsed = z.infer<typeof PermissionSetAdjustmentChangeSchema>;

/**
 * Who holds the set, as the confirmation needs it said: the audiences it is
 * bound to, whether a guest door requests it by name, whether members outside
 * the organization hold it through a position, and whether a delegated
 * administrator may hand it out.
 */
export const PermissionSetAdjustmentHoldersSchema = lazySchema(() => z.object({
  anchors: z.array(z.enum(['everyone', 'guest'])).describe('The audiences the set is bound to'),
  guestDoorRequested: z.boolean().describe('A guest door (a public form) requests the set by name'),
  externalMembers: z.object({
    held: z.boolean().describe('Members outside the organization hold the set through a position'),
    positions: z.array(z.object({
      position: z.string(),
      people: z.number().int().nonnegative().describe('How many external members hold the position'),
    }).strict()).describe('The positions they hold it through'),
  }).strict().nullable().describe('Null when no count is a fact: no active organization, or a read cut short'),
  delegatedAdmins: z.object({
    assignable: z.boolean().describe('A delegated administrator\'s scope allows handing the set out'),
    scopes: z.array(z.object({
      permissionSet: z.string().describe('The set carrying the delegated-administration scope'),
      package: z.string().nullable(),
    }).strict()),
  }).strict(),
}).strict().describe('Who holds a permission set, for the notes a confirmation shows'));

export type PermissionSetAdjustmentHolders = z.input<typeof PermissionSetAdjustmentHoldersSchema>;
/** Post-parse shape of {@link PermissionSetAdjustmentHolders} (ADR-0122). */
export type PermissionSetAdjustmentHoldersParsed = z.infer<typeof PermissionSetAdjustmentHoldersSchema>;

/** What a save did, or what a dry run's save would do, to the stored row. */
export const PERMISSION_SET_ADJUSTMENT_OUTCOMES = Object.freeze(['saved', 'deleted', 'unchanged'] as const);

/** The answer of a save and of a dry run. */
export const PermissionSetAdjustmentAnswerSchema = lazySchema(() => z.object({
  permissionSet: z.string().describe('The set adjusted'),
  package: z.string().describe('The app package that ships it'),
  customizationPackage: z.string().describe('The app\'s paired `.custom` package, where the row is stored'),
  dryRun: z.boolean(),
  outcome: z.enum(PERMISSION_SET_ADJUSTMENT_OUTCOMES).describe(
    '`saved`: the row holds the cells the request changes and the stored cells it leaves alone; `deleted`: the row is gone, the app\'s set applies; `unchanged`: nothing to write',
  ),
  extension: PermissionExtensionSchema.nullable().describe('The row as stored after the request (null: none)'),
  composed: z.object({
    objects: z.record(z.string(), z.record(z.string(), z.unknown())),
    fields: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    systemPermissions: z.array(z.string()).optional(),
    tabPermissions: z.record(z.string(), z.string()).optional(),
  }).strict().describe('The granting part of the set in force after the request'),
  cells: z.array(PermissionSetAdjustmentCellSchema).describe('Every cell of the composed set with its source'),
  widened: z.array(PermissionSetAdjustmentChangeSchema).describe('The cells that give the holders more than they have now'),
  confirmationRequired: z.boolean().describe('A widening is in the request and it does not confirm it'),
  holders: PermissionSetAdjustmentHoldersSchema,
  advisories: z.array(RuntimeAuthoringIssueSchema).optional().describe(
    'The approval flows the saved change breaks: one `warning` for each step, of any package\'s flow, whose write is refused '
    + 'for somebody it was not refused for before (`flow-decider-write-ungranted`). A change another administrator saves at '
    + 'the same moment can count with this one, and a finding of the row\'s own save stands beside them. The same element and '
    + 'the same rule as `SaveMetaItemResponseSchema.advisories`: the change is SAVED, no entry refuses it, and the key is '
    + 'absent when there is nothing to report. A dry run judges no flow and never carries it',
  ),
}).strict().describe('What the permission-set adjustment door answers for a save or a dry run'));

export type PermissionSetAdjustmentAnswer = z.input<typeof PermissionSetAdjustmentAnswerSchema>;
/** Post-parse shape of {@link PermissionSetAdjustmentAnswer} (ADR-0122). */
export type PermissionSetAdjustmentAnswerParsed = z.infer<typeof PermissionSetAdjustmentAnswerSchema>;
