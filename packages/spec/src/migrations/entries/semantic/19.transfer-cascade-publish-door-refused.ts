// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [#37397 · ruling 7000907189 point 4 · ADR-0049] The second door of
// `transfer-cascade-never-offered-refused` (shipped in 19.0.0 for `os validate`,
// `os build` and `os lint`): the runtime publish gate now runs the same rule on
// an `object` and an `object_extension` save (Studio, REST `/meta`, an MCP
// author). A narrowing of that door, not of any key: `FieldSchema` is
// unchanged, so no tombstone and no D2 conversion. A stored row keeps being
// served; only its next publish is judged.
export const entry: SemanticMigration = {
  id: 'transfer-cascade-publish-door-refused',
  surface:
    'an `object` or `object_extension` item published at runtime (Studio, `PUT /api/v1/meta/object/NAME`, '
    + '`PUT /api/v1/meta/object_extension/TARGET`, the MCP and AI authoring doors) with a lookup or master_detail '
    + 'field whose transferBehavior is cascade, where the referenced parent does not offer Change Owner, where '
    + 'an extension adds the field to an object that cannot take a cascade, or where the object holding the field '
    + 'does not serve update; and an `object` or `object_extension` save that makes a cascade already stored on '
    + 'another object unable to run, when that object is of the same package, of a package it depends on, of the '
    + 'platform or of no package (a field another package\'s extension adds to it included), e.g. one setting '
    + 'userActions.transfer to false on the parent it points at.',
  replacement:
    'Set the field\'s transferBehavior to none or remove it, or change the object the finding names (make the '
    + 'parent offer Change Owner, make the extended object offer it, or add update to the child\'s '
    + 'enable.apiMethods). To turn Change Owner off on a parent that stored fields cascade to, first set those '
    + 'fields to none; the refusal names each one. The door answers `422 INVALID_METADATA` with the rule ids '
    + '`os validate` gives: `transfer-cascade-parent-without-change-owner`, '
    + '`transfer-cascade-extension-child-ineligible` and `transfer-cascade-child-update-unexposed`.',
  reason:
    'The Change Owner endpoint never offers such a cascade, so the declaration did nothing and the author who '
    + 'saved it in Studio or over MCP was not told, while `os validate` refused the same metadata. The rule reads '
    + 'the spec predicates the endpoint reads, and they answer the same on the served object, which carries the '
    + 'injected owner_id, as on the authored one. A cascade that could not run before a save is not charged to a '
    + 'save of another object, and a cascade on an object of a package that depends on the saved one is not '
    + 'judged; one that package\'s extension adds to an object the save does see is judged. Nothing the runtime '
    + 'did changes and no stored row changes shape. There is no mechanical rewrite: '
    + 'dropping the cascade and changing the object are different intents.',
  acceptanceCriteria:
    'Publish each object and extension that declares a cascade again: the publish answers 200 with no '
    + '`transfer-cascade-*` issue, and GET /api/v1/data/PARENT/change-owner/cascades lists the relationship. A '
    + 'stored item in a refused shape keeps being served; its next publish is refused until it is changed.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
