// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] Position extension — the customer's difference on an
 * installed app's position: the permission sets added to it and the app's own
 * sets removed from it.
 *
 * A position an app package declares (`definePosition`) distributes the sets
 * its `permissionSets` names. A customer adjusts that list in place, under the
 * position's own name, without replacing the position: one `position_extension`
 * item, written into the app's paired `.custom` package (ADR-0146 D3) and
 * stored under the position's name (one row per package per target, ADR-0168
 * D3). The item records only the difference:
 *
 *  - `addSets` — each a permission set's `name`, and optionally the `package`
 *    that holds it. A set's identity is `(package, name)` (ADR-0150 D3/D7), and
 *    a name on the app's position resolves from the app's package. A set the
 *    customer adds often lives in another app or in the organization
 *    customization package, out of that reach, so each added set carries its
 *    own scope: with `package`, exactly that package's set; without, the
 *    environment's reference (a caller with no package).
 *  - `removeSets` — names the app's position declares, left out.
 *  - `basedOn` — the app's version at the write: advice for the upgrade notice
 *    only, gating nothing (ADR-0146 D2).
 *
 * The effective sets are the app's declared sets less `removeSets`, in the
 * app's order and scope, then `addSets`; a set the app adds in a later version
 * arrives on its own (ADR-0168 D4 decision 2), and a `removeSets` name the app
 * no longer declares is ignored at read. Deleting the item returns the app's
 * declaration. The composition is the runtime's (`@objectstack/core`
 * `positionGrantedSets`), never a new position definition.
 *
 * @example
 * ```ts
 * // position_extension in com.example.crm.custom, stored under crm_sales_rep
 * { extend: 'crm_sales_rep', basedOn: '4.0.0',
 *   addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }
 * ```
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';

const POSITION_EXTENSION_HISTORY =
  'Until this shape was closed these would have been dropped silently — the adjustment still '
  + 'registered, minus whatever the key was meant to carry.';

/** One permission set a position extension adds: its name, and optionally the package that holds it. */
export const PositionExtensionAddedSetSchema = lazySchema(() => strictObject({
  surface: 'this added permission set',
  history: POSITION_EXTENSION_HISTORY,
  aliases: { set: 'name', permissionSet: 'name', packageId: 'package', from: 'package' },
}, {
  name: SnakeCaseIdentifierSchema.describe('Name of the permission set the position distributes in addition'),
  package: z.string().min(1).optional().describe(
    'The package that holds the set; omitted, the set is read as the environment\'s reference (a caller with no package)',
  ),
}).describe('A permission set a position extension adds, with the package it is read from'));

/**
 * The difference a customer keeps on an app's position: sets added, app sets
 * removed. Stored as a `position_extension` item of the app's paired `.custom`
 * package, under the position's name.
 */
export const PositionExtensionSchema = lazySchema(() => strictObject({
  surface: 'this position extension',
  history: POSITION_EXTENSION_HISTORY,
  aliases: {
    position: 'extend', target: 'extend', name: 'extend', extends: 'extend',
    add: 'addSets', permissionSets: 'addSets', removed: 'removeSets', remove: 'removeSets',
  },
  guidance: {
    label:
      'a position extension cannot relabel the position — the label belongs to the app\'s position. '
      + 'Translate it under the position\'s translation key instead.',
  },
}, {
  extend: SnakeCaseIdentifierSchema.describe('Name of the app position (declared by an installed app package) to adjust'),
  addSets: z.array(PositionExtensionAddedSetSchema).optional().describe(
    'Permission sets the position distributes in addition to the app\'s, each read from its own package',
  ),
  removeSets: z.array(SnakeCaseIdentifierSchema).optional().describe(
    'Names of permission sets the app\'s position declares that it no longer distributes',
  ),
  basedOn: z.string().min(1).optional().describe(
    'The app\'s version when the adjustment was written — advice for the upgrade notice only',
  ),
}).describe('Permission sets a customer adds to or removes from an installed app\'s position (ADR-0168 D3.2)'));

export type PositionExtension = z.input<typeof PositionExtensionSchema>;
/** Post-parse shape of {@link PositionExtension} — defaults applied, transforms run (ADR-0122). */
export type PositionExtensionParsed = z.infer<typeof PositionExtensionSchema>;
export type PositionExtensionAddedSet = z.input<typeof PositionExtensionAddedSetSchema>;
/** Post-parse shape of {@link PositionExtensionAddedSet} — defaults applied, transforms run (ADR-0122). */
export type PositionExtensionAddedSetParsed = z.infer<typeof PositionExtensionAddedSetSchema>;
