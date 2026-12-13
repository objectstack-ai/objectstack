// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D2, ADR-0146 D2: outside a package's
// dependency closure two packages each keep an item of a name under their own
// package id). A stored row of a sealed package-scoped type, bound to a package
// that ships none of the name and has no claim on any package that does (no
// shipper, no shipper's customization pair, it and every shipper declare a
// namespace and the two differ, the name is no bare name the platform requests,
// no dependency on a shipper of a type a declared override applies to) and
// whose body declares no `overrides`, is that package's own item. The reads served
// nothing at its address and the boot census named it for deletion; entry
// stored-row-of-a-non-holder-under-two-holders said to delete it. They now
// serve it at its own address. One arm narrows: the read naming no package of
// such a name, which served the shipper's item (or, where the row stood in the
// shipper's registry slot, the row's body), now refuses naming both holders,
// and the registry slot keeps the row in its own package's slot. No key is added, removed or re-shaped and no stored row changes
// shape, so no tombstone and no D2 conversion. No relevance question: the
// move turns on which installed packages ship a name and which rows a
// deployment stores, which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'stored-row-of-an-unrelated-package-is-its-own-item',
  surface:
    'The reads of a metadata item of the types flow, action, hook, webhook, mapping, connector, app, page, dataset, '
    + 'analytics_cube, book, tool, skill, ai_context, knowledge_source and agent, for a name an installed package ships '
    + 'while the environment stores an active row of it bound to another package that ships none of the name, is no '
    + 'shipper\'s customization pair (ID.custom, or an App\'s shared pair), declares a namespace that differs from '
    + 'the namespace every shipper declares (a package or a shipper that declares none, or that the registry does not '
    + 'list, meets the shipper), is not a name the platform requests by its bare spelling, does not depend on a '
    + 'shipper when the type is one a declared override applies to (flow, action, mapping, app, page, dataset, book), '
    + 'and whose body declares no overrides: '
    + 'GET /api/v1/meta/TYPE/NAME?package=ID, GET /api/v1/meta/TYPE?package=ID, GET /api/v1/meta/TYPE, '
    + 'GET /api/v1/meta/TYPE/NAME/layers?package=ID, the read naming no package (GET /api/v1/meta/TYPE/NAME, '
    + '/layers, /published, and the in-process item and execution reads with no packageId), and the boot census '
    + 'metadata_sealed_overlay_unserved',
  replacement:
    'Nothing to rewrite for a reader of that package\'s item: GET /api/v1/meta/TYPE/NAME?package=ID now answers the '
    + 'row, and the list names it beside the shipper\'s item. Supersedes the first arm of '
    + 'stored-row-of-a-non-holder-under-two-holders for such a row: keep it, do not delete it. A caller that reads '
    + 'the name without ?package= gets 409 RESOURCE_CONFLICT (reason ambiguous-in-environment) naming each holder in '
    + 'details.candidates where it got the shipper\'s item (for action, hook, webhook, connector, analytics_cube, '
    + 'tool, skill, ai_context, knowledge_source and agent, whose registry slot the row stood in, the row\'s own '
    + 'body): name the package, GET /api/v1/meta/TYPE/NAME?package=SHIPPER for the shipped item. For those ten '
    + 'types, ?package=SHIPPER, the shipper\'s entry in GET /api/v1/meta/TYPE and the runtime, which served the '
    + 'row\'s body, now serve the shipper\'s item: the row stands in its own package\'s registry slot.',
  reason:
    'Two packages with no dependency relation each keep their item of a name under their own package id (ADR-0146 '
    + 'D2, ADR-0048 §3.3), and installing the second changes nothing a stored reference of the first means (ADR-0150 '
    + 'D10). The managed seal (ADR-0131 D6) judged the name alone, so a package\'s own item was declined as an '
    + 'overlay of the other package\'s shipped item: its own address served nothing and the boot census told the '
    + 'operator to delete it. The reads now judge the row\'s package, so it is served at its own address. The name '
    + 'then has two holders, so the read naming no package refuses naming both, as it refuses a name two packages '
    + 'ship, where it served the shipper\'s item by the package\'s absence (for a type whose registry slot the row '
    + 'stood in, the row\'s own body). The registry slot judges the row\'s package too, so the row no longer stands in '
    + 'the shipper\'s slot. A row that declares overrides, and one of '
    + 'a shipper, its pair, a co-owner of its namespace, a package that declares no namespace or that the registry '
    + 'does not list (or beside a shipper that declares none), a dependent of an overridable type, or of a bare name '
    + 'the platform requests, keeps its reading. '
    + 'There is no mechanical rewrite: which package\'s item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such row: GET /api/v1/meta/TYPE/NAME?package=ID answers it, in both registration orders and after a '
    + 'restart; GET /api/v1/meta/TYPE?package=ID lists it; GET /api/v1/meta/TYPE lists it beside the shipper\'s item '
    + 'and GET /api/v1/meta/TYPE/NAME?package=SHIPPER and the runtime serve the shipper\'s item; '
    + 'the boot census metadata_sealed_overlay_unserved does not name it; and every caller that read the name '
    + 'without ?package= reads it with ?package=PACKAGE naming the package it means, since that read now answers '
    + '409 RESOURCE_CONFLICT naming each holder in details.candidates.',
};
