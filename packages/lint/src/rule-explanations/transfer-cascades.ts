// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Change Owner cascades that can never run (`validate-transfer-cascades.ts`) ──

/** What every transfer-cascade id shares: where the verdict comes from and why it refuses. */
const TRANSFER_CASCADE_SHARED =
  'A `transferBehavior: \'cascade\'` on a lookup or master_detail field asks a Change Owner of the ' +
  'referenced (parent) record to move the records here that point at it, and that the parent\'s previous ' +
  'owner holds, to the new owner too. The Change Owner endpoint re-judges every relationship on every call ' +
  'and offers only the ones that can act, so nothing wrong happens at run time; but a declaration it never ' +
  'offers is a key nothing honours (ADR-0049), and the author would never be told. The verdicts come from ' +
  'the same spec predicates the endpoint reads (`resolveUserActionTransfer`, ' +
  '`transferCascadeIneligibilityReason`, `apiExposureDenialReason` in `@objectstack/spec/data`), on the ' +
  'objects as the registry serves them, every object extension\'s fields folded in. An object this stack ' +
  'does not declare cannot be judged, on either side of the relationship, and is skipped.';

/** Where these ids run, and what the field parse already refuses. */
const TRANSFER_CASCADE_SCOPE =
  'Judged by `os validate`, `os build` and `os lint`, and at the runtime publish gate on an `object` or ' +
  '`object_extension` save (Studio, the `/meta` API, an MCP author). A save there is refused for a cascade it ' +
  'declares, and for one a stored object declares that the save itself makes unable to run, such as turning ' +
  'Change Owner off on its parent; the finding names that object\'s field. The save sees the ' +
  'objects of its own package and of its declared dependencies, platform objects and objects of no package, each ' +
  'with the fields every package\'s extensions add. So a cascade on an object of a package that depends on the ' +
  'saved one is not judged, but one that package\'s extension adds to an object the save sees is. A cascade ' +
  'that could not run before the save is not charged to it. The field parse refuses the other shapes with ' +
  'their own prescription: ' +
  '`transferBehavior` off a lookup or master_detail field, `\'cascade\'` on a multi-value reference or ' +
  'on a reference to a `sys_` object; and `ObjectSchema` refuses a cascade on a field the object declares ' +
  'itself when the object cannot take one. Those are not reported again here.';

export const TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER_EXPLANATION: RuleExplanation = {
  rule: 'transfer-cascade-parent-without-change-owner',
  covers: 'why a cascade needs a parent that offers Change Owner',
  paragraphs: [
    TRANSFER_CASCADE_SHARED,
    'The cascade runs inside a Change Owner of the parent and nowhere else, and the endpoint refuses the ' +
      'whole call on an object that does not offer the action. A parent does not offer it when it is not ' +
      'structurally eligible (ownership `business_unit`, `org` or `none`, any `managedBy`, ' +
      '`systemFields: false`, an `owner_id` declared readonly, an external object with no provable owner) or ' +
      'when its `userActions.transfer` is off, by the author or by the `controlled_by_parent` default. The ' +
      'message names which; where the parent can be changed to offer the action, the reason ends with that ' +
      'change. Otherwise the fix is on the field: set it to `none` or remove it.',
    TRANSFER_CASCADE_SCOPE,
  ],
};

export const TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE_EXPLANATION: RuleExplanation = {
  rule: 'transfer-cascade-extension-child-ineligible',
  covers: 'why an extension field cannot cascade onto this object',
  paragraphs: [
    TRANSFER_CASCADE_SHARED,
    'A cascade moves the records of the object that declares the field, by the same Change Owner action, ' +
      'so that object must offer the action itself: structurally eligible, not a `controlled_by_parent` ' +
      'detail (its access already follows its master), and its `userActions.transfer` not off. `ObjectSchema` ' +
      'refuses a cascade on a field the object declares itself, but a field an object extension ' +
      '(`objectExtensions[].fields`) adds never passes through that parse, so this rule judges it on the ' +
      'extended object. An extension\'s `fieldPatches` cannot carry `transferBehavior` at all: a patch sets ' +
      'display properties only, and its schema refuses the key.',
    TRANSFER_CASCADE_SCOPE,
  ],
};

export const TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED_EXPLANATION: RuleExplanation = {
  rule: 'transfer-cascade-child-update-unexposed',
  covers: 'why a cascading object must serve update',
  paragraphs: [
    TRANSFER_CASCADE_SHARED,
    'The cascade reads and writes the child\'s rows as a second object of the call, each move the caller\'s ' +
      'own update, so the child is asked its own declared API exposure for `update`, the operation the data ' +
      'route judges. An object with `enable.apiEnabled: false`, or an `enable.apiMethods` list that does not ' +
      'grant update, is left out of the cascades Change Owner offers. Either open update on the child or set ' +
      'the field to `none`.',
    TRANSFER_CASCADE_SCOPE,
  ],
};
