// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #44107: `field-label-duplicate` compares the labels an object is served with
// once every extension's `fieldPatches` are applied. It narrows one shape (a
// patch into a label the object already shows) and widens one (a field added
// under a label whose holder is patched away). No key changes and no D2
// conversion exists: which field keeps the label is the author's choice, and
// a stored row is not judged again until it is published.
export const entry: SemanticMigration = {
  id: 'object-extension-patched-label-clash-judged',
  surface:
    'an object extension whose `fieldPatches` give one field of the object it extends a label another visible field '
    + 'of that object already shows, as written or in a locale a reader is served, '
    + 'e.g. `{ extend: \'crm_lead\', fieldPatches: { stage: { label: \'Status\' } } }` on an object whose `status` '
    + 'field reads Status. Judged by `os validate`, `os lint` and `os build` where the stack declares the object, and '
    + 'by the publish door of an `object_extension` item (Studio, `PUT /api/v1/meta/object_extension/TARGET`, the MCP '
    + 'and AI authoring doors).',
  replacement:
    'Give the patch a label no other visible field of the object shows, or patch the other field\'s label as well: '
    + '`fieldPatches: { stage: { label: \'Status\' }, status: { label: \'Vendor status\' } }` is accepted, because the '
    + 'labels are compared after every patch is applied. The refusal is `field-label-duplicate` (`422 INVALID_METADATA` '
    + 'at the door, located on the extended object, `objects.TARGET.fields`), and its hint names the patched field.',
  reason:
    'The registry serves a patched label on every read, so such a patch put two columns of one name in every grid, '
    + 'card and form of the object, and a person editing one could not tell it from the other. The rule read the '
    + 'fields an extension adds and not the labels it patches, so the patch validated, built and published. The same '
    + 'gap refused a correct entry: a field added under a label whose holder the entry patches away was reported '
    + 'although the object serves no clash; that entry is now accepted. Patches are read in the registry\'s order: the '
    + 'highest `priority` decides a label, and one that two packages patch at the deciding priority is not judged. '
    + 'Measured at the change: no first-party extension patches a label, so none is newly refused. ADR-0087, ADR-0146 D10.',
  acceptanceCriteria:
    '`os validate` reports no `field-label-duplicate`, each extension publishes again with a 200, and every visible '
    + 'field of the extended object reads under its own label. An extension already installed or stored in the shape '
    + 'keeps being served; its next build or publish is refused until one of the labels changes.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};
