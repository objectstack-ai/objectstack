// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] Permission extension — the customer's difference on an
 * installed app's permission set: only the cells the customer changed.
 *
 * A permission set an app package ships (`definePermissionSet`) is read-only
 * to the customer as a whole. The customer adjusts it in place, under the
 * set's own name, without cloning it: one `permission_extension` item, written
 * into the app's paired `.custom` package (ADR-0146 D3) and stored under the
 * set's name (one row per package per target, ADR-0168 D3). The item is a
 * SPARSE permission set — its cells are named exactly as the set names them
 * (`PermissionSetSchema`):
 *
 *  - `objects` — per object, the operation bits and the record scopes;
 *  - `fields` — per `object.field`, `readable` and `editable`;
 *  - `systemPermissions` — a set, so two lists: `add` and `remove`;
 *  - `tabPermissions` — per app, its visibility.
 *
 * `extend` names the set, `package` the app package that ships it (stamped by
 * the server), and `basedOn` the app's version at the write — advice for the
 * upgrade notice only, gating nothing (ADR-0146 D2).
 *
 * The effective set, per cell: the extension's value where it names the cell,
 * the app's current value everywhere else (ADR-0168 D2). Deleting the item
 * returns the app's set. A cell the app changes in a later version follows
 * the app unless the customer wrote it. The composition is the runtime's, at
 * the security catalog read (`@objectstack/core` `createSecurityCatalogReader`).
 *
 * ## Not carried (ADR-0168 D3.3)
 *
 * The set's `name`, its `label` and `description` (translation's), `isDefault`
 * (the accept-or-decline of a suggestion to everyone), `adminScope`,
 * `rowLevelSecurity` and the protection envelope. The shape is closed: what it
 * does not carry is not adjustable through it.
 *
 * ## Unreadable (ADR-0168 D4.7)
 *
 * A stored row of the pair that does not parse as this shape — an unknown cell
 * name included — makes the set it targets grant NOTHING until the row is
 * repaired or deleted. It never falls back to the app's value, which could
 * widen.
 *
 * @example
 * ```ts
 * // permission_extension in com.example.crm.custom, stored under crm_sales_user
 * { extend: 'crm_sales_user', package: 'com.example.crm', basedOn: '4.0.0',
 *   objects: { crm_account: { allowExport: false } } }
 * ```
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { checkOwnDeleteNotOnWildcard } from './object-permission-grants';
import { ObjectAccessScopeSchema } from './permission.zod';

const PERMISSION_EXTENSION_HISTORY =
  'A stored permission extension carrying a key outside this shape is unreadable: the permission set it '
  + 'adjusts grants nothing until the row is repaired or deleted (ADR-0168 D4.7).';

/** The cell guidance a key the shape does not carry answers with (ADR-0168 D3.3, "Not carried"). */
const NOT_ADJUSTABLE = (key: string, why: string): string =>
  `\`${key}\` is not adjustable through a permission extension (ADR-0168 D3.3): ${why}`;

/**
 * [ADR-0168 D3.3] The cells of one object a permission extension may name —
 * the operation bits and the record scopes of `ObjectPermissionSchema`, each
 * optional (a cell the extension does not name is the app's).
 */
export const PermissionExtensionObjectCellsSchema = lazySchema(() => strictObject({
  surface: 'this permission extension object entry',
  history: PERMISSION_EXTENSION_HISTORY,
  aliases: { read: 'allowRead', create: 'allowCreate', edit: 'allowEdit', delete: 'allowDelete', export: 'allowExport' },
}, {
  allowRead: z.boolean().optional().describe('Read permission'),
  allowCreate: z.boolean().optional().describe('Create permission'),
  allowEdit: z.boolean().optional().describe('Edit permission (requires read on the composed entry)'),
  allowDelete: z.boolean().optional().describe('Delete permission (requires read on the composed entry)'),
  allowDeleteOwn: z.boolean().optional().describe('Delete, by id, the records of this object the person owns (requires read on the composed entry; never on the `*` entry)'),
  allowExport: z.boolean().optional().describe('Export permission'),
  allowTransfer: z.boolean().optional().describe('Change record ownership'),
  allowRestoreOwnDeleted: z.boolean().optional().describe('Recycle bin: restore the entries the caller deleted'),
  manageRecycleBin: z.boolean().optional().describe('Recycle bin administration on this object'),
  viewAllRecords: z.boolean().optional().describe('View All Data (bypass sharing) on this object'),
  modifyAllRecords: z.boolean().optional().describe('Modify All Data (bypass sharing) on this object'),
  viewAllFields: z.boolean().optional().describe('A read vote on every field of this object'),
  readScope: ObjectAccessScopeSchema.optional().describe('Read depth: own|own_and_reports|unit|unit_and_below|company|org'),
  writeScope: ObjectAccessScopeSchema.optional().describe('Write depth: own|own_and_reports|unit|unit_and_below|company|org'),
}).describe('The object cells a permission extension changes, each the customer\'s value'));

/** [ADR-0168 D3.3] The cells of one field a permission extension may name. */
export const PermissionExtensionFieldCellsSchema = lazySchema(() => strictObject({
  surface: 'this permission extension field entry',
  history: PERMISSION_EXTENSION_HISTORY,
  aliases: { read: 'readable', visible: 'readable', write: 'editable', edit: 'editable' },
  guidance: {
    when: NOT_ADJUSTABLE('when', 'a field entry\'s row condition stays the app\'s; adjust `readable` or `editable` only.'),
  },
}, {
  readable: z.boolean().optional().describe('Field read access'),
  editable: z.boolean().optional().describe('Field edit access'),
}).describe('The field cells a permission extension changes, each the customer\'s value'));

/** [ADR-0168 D3.3] Feature permissions are a set: an extension adds names to it and removes names from it. */
export const PermissionExtensionSystemPermissionsSchema = lazySchema(() => strictObject({
  surface: 'this permission extension systemPermissions',
  history: PERMISSION_EXTENSION_HISTORY,
  aliases: { added: 'add', grant: 'add', removed: 'remove', revoke: 'remove' },
}, {
  add: z.array(z.string().min(1)).optional().describe('Feature permissions the set grants in addition to the app\'s'),
  remove: z.array(z.string().min(1)).optional().describe('Feature permissions of the app\'s set it no longer grants'),
}).describe('Feature permissions added to and removed from the app\'s set'));

/** `<object>.<field>` — the form a permission set's `fields` key takes (ADR-0168 D3.3). */
const QUALIFIED_FIELD_KEY = /^[^.\s]+\.[^.\s]+$/;

/**
 * The difference a customer keeps on an app's permission set: only the cells
 * the customer changed. Stored as a `permission_extension` item of the app's
 * paired `.custom` package, under the set's name.
 */
export const PermissionExtensionSchema = lazySchema(() => strictObject({
  surface: 'this permission extension',
  history: PERMISSION_EXTENSION_HISTORY,
  aliases: {
    permissionSet: 'extend', target: 'extend', extends: 'extend',
    packageId: 'package', app: 'package',
    objectPermissions: 'objects', fieldPermissions: 'fields', tabs: 'tabPermissions',
  },
  guidance: {
    name: NOT_ADJUSTABLE('name', 'the row is filed under the set\'s name; name the set in `extend`.'),
    label: NOT_ADJUSTABLE('label', 'the label belongs to the app\'s set — translate it under the set\'s translation key.'),
    description: NOT_ADJUSTABLE('description', 'the description belongs to the app\'s set.'),
    isDefault: NOT_ADJUSTABLE('isDefault', 'accept or decline the app\'s suggestion to everyone instead.'),
    adminScope: NOT_ADJUSTABLE('adminScope', 'a delegated-administration scope stays the app\'s.'),
    rowLevelSecurity: NOT_ADJUSTABLE('rowLevelSecurity', 'an app\'s row-level rules stay the app\'s.'),
    protection: NOT_ADJUSTABLE('protection', 'the protection envelope is the app\'s.'),
  },
}, {
  extend: SnakeCaseIdentifierSchema.describe('Name of the app\'s permission set (shipped by an installed app package) to adjust'),
  package: z.string().min(1).describe('The app package that ships the set — the pair\'s base; stamped by the server'),
  basedOn: z.string().min(1).optional().describe(
    'The app\'s version when the adjustment was written — advice for the upgrade notice only',
  ),
  objects: z.record(z.string().min(1), PermissionExtensionObjectCellsSchema).superRefine(checkOwnDeleteNotOnWildcard).optional().describe(
    'Per object, the operation bits and record scopes the customer changed',
  ),
  fields: z.record(
    z.string().regex(QUALIFIED_FIELD_KEY, { message: 'A field key is `<object>.<field>`, as the permission set names it' }),
    PermissionExtensionFieldCellsSchema,
  ).optional().describe('Per `object.field`, the `readable` / `editable` cells the customer changed'),
  systemPermissions: PermissionExtensionSystemPermissionsSchema.optional().describe(
    'Feature permissions added to and removed from the app\'s set',
  ),
  tabPermissions: z.record(z.string().min(1), z.enum(['visible', 'hidden', 'default_on', 'default_off'])).optional().describe(
    'Per app, the visibility the customer set',
  ),
}).describe('The cells a customer changed on an installed app\'s permission set (ADR-0168 D3.3)'));

export type PermissionExtension = z.input<typeof PermissionExtensionSchema>;
/** Post-parse shape of {@link PermissionExtension} — defaults applied, transforms run (ADR-0122). */
export type PermissionExtensionParsed = z.infer<typeof PermissionExtensionSchema>;
export type PermissionExtensionObjectCells = z.input<typeof PermissionExtensionObjectCellsSchema>;
/** Post-parse shape of {@link PermissionExtensionObjectCells} — defaults applied, transforms run (ADR-0122). */
export type PermissionExtensionObjectCellsParsed = z.infer<typeof PermissionExtensionObjectCellsSchema>;
export type PermissionExtensionFieldCells = z.input<typeof PermissionExtensionFieldCellsSchema>;
/** Post-parse shape of {@link PermissionExtensionFieldCells} — defaults applied, transforms run (ADR-0122). */
export type PermissionExtensionFieldCellsParsed = z.infer<typeof PermissionExtensionFieldCellsSchema>;
export type PermissionExtensionSystemPermissions = z.input<typeof PermissionExtensionSystemPermissionsSchema>;
/** Post-parse shape of {@link PermissionExtensionSystemPermissions} — defaults applied, transforms run (ADR-0122). */
export type PermissionExtensionSystemPermissionsParsed = z.infer<typeof PermissionExtensionSystemPermissionsSchema>;

/** The cell names of one object entry an extension may carry, in `ObjectPermissionSchema`'s spelling. */
export const PERMISSION_EXTENSION_OBJECT_CELLS = Object.freeze([
  'allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'allowDeleteOwn', 'allowExport', 'allowTransfer',
  'allowRestoreOwnDeleted', 'manageRecycleBin', 'viewAllRecords', 'modifyAllRecords', 'viewAllFields',
  'readScope', 'writeScope',
] as const);

/** The cell names of one field entry an extension may carry. */
export const PERMISSION_EXTENSION_FIELD_CELLS = Object.freeze(['readable', 'editable'] as const);
