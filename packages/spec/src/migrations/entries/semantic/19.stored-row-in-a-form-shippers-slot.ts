// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #44158 (ADR-0131 D6, ADR-0150 D3). The registry hydrator laid a stored row
// of a sealed `form` in the bare slot of a name another package ships, so
// every read of the shipper's form served the row's body, though the boot
// census already said no read serves such a row. It is no longer registered,
// as a declined row of the ten types of entry
// stored-row-of-an-unrelated-package-is-its-own-item and a `doc` row already
// were not. A `position` or `capability` row of this shape is not covered: the
// boot refuses it (ADR-0048 N.3). No key is added, removed or re-shaped and no
// stored row changes shape, so no tombstone and no D2 conversion. No relevance
// question: the move turns on which installed packages ship a name and which
// rows a deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'stored-row-in-a-form-shippers-slot',
  surface:
    'The reads of a form an installed package ships in code while the environment stores an active form row of the '
    + 'same name bound to another package that is not the shipper\'s customization pair (SHIPPER.custom): '
    + 'GET /api/v1/meta/form/NAME, GET /api/v1/meta/form/NAME?package=SHIPPER, GET /api/v1/meta/form and the '
    + 'runtime\'s read of the form, with the row\'s package enabled or disabled. Such a row was saved into its package '
    + 'before the shipper was installed, or before a version of it shipped the name; a save made after that is refused '
    + '403 NOT_OVERRIDABLE',
  replacement:
    'These reads now serve the shipper\'s form, where they served the stored row\'s body as the shipper\'s. The row '
    + 'stays stored, served by no form read and named by the boot census metadata_sealed_overlay_unserved, as before. '
    + 'GET /api/v1/meta/form/NAME?package=ROW_PACKAGE does not serve it, before or after: it answers 409 '
    + 'RESOURCE_CONFLICT naming the shipper. First read and keep the row\'s stored body from its sys_metadata record: '
    + 'GET /api/v1/data/sys_metadata filtered by type form, name NAME, state active and package_id ROW_PACKAGE, the '
    + 'body being its metadata field. If its content is still wanted, save it as a new form under a name the shipper does not ship, or as a declared '
    + 'override in the shipper\'s customization pair (?package=SHIPPER.custom, with '
    + 'overrides: { package: SHIPPER, basedOn: VERSION }). Then delete the row naming its package '
    + '(DELETE /api/v1/meta/form/NAME?package=ROW_PACKAGE).',
  reason:
    'A form a package ships is sealed (ADR-0131 D6): another package\'s stored row of the name is no edit of it. The '
    + 'row took the shipper\'s place in the registry whenever it was loaded, so the shipper\'s form answered another '
    + 'package\'s body, a disabled package\'s included, while the boot census told the operator that no read serves the '
    + 'row. There is no mechanical rewrite: whether the row\'s content is wanted, and under which name, is a judgement '
    + 'about that deployment.',
  acceptanceCriteria:
    'After a restart, the boot census metadata_sealed_overlay_unserved names no form row whose content is still '
    + 'wanted, and for every such name GET /api/v1/meta/form/NAME?package=SHIPPER and the entry in '
    + 'GET /api/v1/meta/form answer the shipper\'s own form. A declared override in SHIPPER.custom and the shipper\'s '
    + 'own stored row are served as before.',
};
