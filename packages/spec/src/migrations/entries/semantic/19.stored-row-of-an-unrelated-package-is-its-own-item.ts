// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D2, ADR-0146 D2: outside a package's
// dependency closure two packages each keep an item of a name under their own
// package id). A stored row of a sealed package-scoped type, bound to a package
// that ships none of the name and has no claim on any package that does (no
// shipper, no shipper's customization pair, it and every shipper declare a
// namespace and the two differ (a stack of several packages is a shipper of the
// items it holds itself, in the namespace it declares: the registry lists no
// package under its id; an `action` is excepted, left out of this change
// ([#44079 M2]) until #44492 gives a stack's own action a namespace address, so
// a stack holds no action as such an item and an action row bound to another
// namespace stays refused), the name is no bare name the platform requests,
// no dependency on a shipper of a type a declared override applies to) and
// whose body declares no `overrides`, is that package's own item. The reads served
// nothing at its address and the boot census named it for deletion; entry
// stored-row-of-a-non-holder-under-two-holders said to delete it. They now
// serve it at its own address. One arm narrows: the read naming no package of
// such a name, which served the shipper's item (or, where the row stood in the
// shipper's registry slot, the row's body), now refuses naming both holders,
// and, for action, hook, webhook, connector, analytics_cube, tool, skill,
// ai_context, knowledge_source and agent, the registry slot keeps the row in its
// own package's slot (a flow row too; mapping, app, page, dataset and book
// register no such row, as before), so for those ten a door that resolves the
// name over the registry's holders with no caller package refuses naming both
// too. For the ten types whose registry slot such a row stood in, a
// declined row bound to a package that neither ships the name nor is a
// shipper's pair is no longer registered, so the shipper's address and the
// runtime serve the shipper's item. A declined flow row so bound was
// registered by name under its own package too, so the registry counted that
// package as a second holder of the name: the read naming no package refused
// naming both, the runtime armed no flow of the name, and the row's own
// address (?package= its package, /layers at it and the in-process execution
// read at it) served the row's body. It is no longer registered either, so the
// read naming no package and the runtime serve the shipper's flow, and the
// row's own address serves no item. No key is added, removed or re-shaped and no stored row changes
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
    + 'list, meets the shipper; one id the registry does not list is judged by its namespace all the same: that of a '
    + 'stack of several packages, for the items the stack holds itself, outside its packages, which are judged in '
    + 'the namespace the stack\'s own manifest declares; an action is excepted, left out of this change ([#44079 M2]) '
    + 'until #44492 gives a stack\'s own action a namespace address, so a stack holds no action as such an item and an '
    + 'action row bound to another namespace stays refused, not served), is not a name the platform requests by its bare spelling, does not depend on a '
    + 'shipper when the type is one a declared override applies to (flow, action, mapping, app, page, dataset, book), '
    + 'and whose body declares no overrides: '
    + 'GET /api/v1/meta/TYPE/NAME?package=ID, GET /api/v1/meta/TYPE?package=ID, GET /api/v1/meta/TYPE, '
    + 'GET /api/v1/meta/TYPE/NAME/layers?package=ID, the read naming no package (GET /api/v1/meta/TYPE/NAME, '
    + '/layers, /published, and the in-process item and execution reads with no packageId), and the boot census '
    + 'metadata_sealed_overlay_unserved; for action, hook, webhook, connector, analytics_cube, tool, skill, '
    + 'ai_context, knowledge_source and agent, also a door that resolves the name over the registry\'s holders with '
    + 'no caller package (the declared-webhook lookup behind webhook activation and redelivery, among others), and '
    + 'the shipper\'s address and the runtime for a declined row of that name bound to a package that neither ships '
    + 'it nor is a shipper\'s customization pair (a co-owner of a shipper\'s namespace, a package that declares no '
    + 'namespace or that the registry does not list, a dependent of an overridable type, or a declared override the '
    + 'reads do not serve); for flow, the read naming no package, the runtime, and GET /api/v1/meta/flow/NAME?package=ID, '
    + '/layers?package=ID and the in-process execution read at ID for a declined row of that name bound to such a '
    + 'package ID',
  replacement:
    'Nothing to rewrite for a reader of that package\'s item: GET /api/v1/meta/TYPE/NAME?package=ID now answers the '
    + 'row, and the list names it beside the shipper\'s item. Supersedes the first arm of '
    + 'stored-row-of-a-non-holder-under-two-holders for such a row: keep it, do not delete it. A caller that reads '
    + 'the name without ?package= gets 409 RESOURCE_CONFLICT (reason ambiguous-in-environment) naming each holder in '
    + 'details.candidates where it got the shipper\'s item (for action, hook, webhook, connector, analytics_cube, '
    + 'tool, skill, ai_context, knowledge_source and agent, whose registry slot the row stood in, the row\'s own '
    + 'body): name the package, GET /api/v1/meta/TYPE/NAME?package=SHIPPER for the shipped item. For those ten '
    + 'types, ?package=SHIPPER, the shipper\'s entry in GET /api/v1/meta/TYPE and the runtime, which served the '
    + 'row\'s body, now serve the shipper\'s item: the row stands in its own package\'s registry slot. For those ten '
    + 'types, a door that resolves the name over the registry\'s holders with no caller package answered the shipper\'s slot and now '
    + 'refuses naming both holders (ambiguous-in-environment): name the package. For those ten types, a declined '
    + 'row bound to a package that neither ships the name nor is a shipper\'s customization pair was registered by '
    + 'name, so ?package=SHIPPER and the runtime served that row\'s body; it is no longer registered, so they serve '
    + 'the shipper\'s item. The row stays stored, served by no read and named by the boot census: delete it, or '
    + 're-author it as the shipper\'s pair\'s declared override where the type takes one, or as its package\'s own '
    + 'item. A declined flow row so bound was registered by name under its own package too, a second holder of the '
    + 'name: the read naming no package answered 409 naming both, the runtime armed no flow of the name, and '
    + '?package=ID of the row\'s package, /layers there (code and effective) and the execution read there served the '
    + 'row\'s body. It is no longer registered, so the read naming no package and the runtime serve the shipper\'s '
    + 'flow and ?package=ID of the row\'s package answers no item: a caller that read the row there reads nothing. '
    + 'No metadata door removes that row while a package ships the name (the in-process delete at its own address '
    + 'refused NOT_OVERRIDABLE, status 403, before and after), and uninstalling the row\'s package does not remove '
    + 'it either (by reading, not measured); it is not armed and stays at rest, so no delete is needed. To keep its '
    + 'effect, re-author it under a name the shipper does not ship, as its package\'s own item where its package '
    + 'has no claim on the shipper, or as the shipper\'s pair\'s declared override. Where the shipper is a stack of '
    + 'several packages that holds the item itself, ?package= takes the stack\'s own id. A flow (its inbound hook '
    + 'included) or a connector saved before the stack shipped the name stopped being served with that upgrade and '
    + 'is served again, beside the stack\'s: check that both are wanted, and delete the saved one naming its package '
    + 'if not. An action saved in a package of another namespace, under a name a stack holds itself, stays refused as '
    + 'before (NOT_OVERRIDABLE): a stack\'s own action has no namespace address until a later change gives it one, so '
    + 'action is left out of this move, as a permission set is. A caller of the stack\'s flow, inbound hook or connector by its bare name moves to the stack\'s '
    + 'namespace address: /api/v1/automation/NAMESPACE/FLOW, /api/v1/automation/hooks/NAMESPACE/FLOW/HOOK_ID, '
    + '/api/v1/automation/connectors/NAMESPACE/CONNECTOR/connection.',
  reason:
    'Two packages with no dependency relation each keep their item of a name under their own package id (ADR-0146 '
    + 'D2, ADR-0048 §3.3), and installing the second changes nothing a stored reference of the first means (ADR-0150 '
    + 'D10). The managed seal (ADR-0131 D6) judged the name alone, so a package\'s own item was declined as an '
    + 'overlay of the other package\'s shipped item: its own address served nothing and the boot census told the '
    + 'operator to delete it. The reads now judge the row\'s package, so it is served at its own address. The name '
    + 'then has two holders, so the read naming no package refuses naming both, as it refuses a name two packages '
    + 'ship, where it served the shipper\'s item by the package\'s absence (for a type whose registry slot the row '
    + 'stood in, the row\'s own body). The registry slot judges the row\'s package too, so, for every type but mapping, '
    + 'app, page, dataset and book (which register no such row, as before), the row no longer stands in the '
    + 'shipper\'s slot and every holder of the name is counted. A row that declares overrides, and one of '
    + 'a shipper, its pair, a co-owner of its namespace, a package that declares no namespace or that the registry '
    + 'does not list (or beside a shipper that declares none; a stack that holds the item itself is judged in the namespace its '
    + 'manifest declares, though the registry lists no package under its id; an action is excepted, left out of this '
    + 'change ([#44079 M2]) until #44492 gives a stack\'s own action a namespace address, so a stack holds no action '
    + 'as such an item and an action row bound to another namespace stays refused), a dependent of an overridable type, '
    + 'or of a bare name '
    + 'the platform requests, keeps its reading at its own address and on the read naming no package (a declined '
    + 'flow row bound to a package that neither ships the name nor is a shipper\'s customization pair excepted, '
    + 'below). For the ten '
    + 'types the registry no longer holds such a row where the reads decline it and it is bound to a package that '
    + 'neither ships the name nor is a shipper\'s customization pair (a shipper\'s own row and its pair\'s row stay '
    + 'registered), as it held no declined package-less row: the census already said no read serves it, and the shipper\'s address and the '
    + 'runtime now agree. A declined flow row so bound was still registered by name under its own package, so the '
    + 'registry counted that package as a second holder: the flow-name resolver refused the bare name and the '
    + 'shipper\'s flow was armed at no step, while the row\'s own address served its body. It now leaves the '
    + 'registry too, so the shipper\'s flow is armed alone and no read serves the row\'s body (/layers at its '
    + 'package still reports the stored row as its overlay). '
    + 'There is no mechanical rewrite: which package\'s item a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such row: GET /api/v1/meta/TYPE/NAME?package=ID answers it, in both registration orders and after a '
    + 'restart; GET /api/v1/meta/TYPE?package=ID lists it; GET /api/v1/meta/TYPE lists it beside the shipper\'s item '
    + 'and GET /api/v1/meta/TYPE/NAME?package=SHIPPER and the runtime serve the shipper\'s item; '
    + 'the boot census metadata_sealed_overlay_unserved does not name it; and every caller that read the name '
    + 'without ?package= reads it with ?package=PACKAGE naming the package it means, since that read now answers '
    + '409 RESOURCE_CONFLICT naming each holder in details.candidates. For a declined flow row bound to a package '
    + 'that neither ships the name nor is a shipper\'s customization pair, in both registration orders after a '
    + 'restart: the shipper\'s flow is armed, the read naming no package serves it, and '
    + 'GET /api/v1/meta/flow/NAME?package=ID of the row\'s package answers no item. '
    + 'For an action bound to a package of another namespace, under a name a stack holds itself: the save stays '
    + 'refused 403 NOT_OVERRIDABLE and no row of it is served, as before — action is left out of this change until '
    + '#44492 gives a stack\'s own action a namespace address.',
};
