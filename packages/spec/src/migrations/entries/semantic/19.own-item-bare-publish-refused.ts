// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7666203447 on #34402 (ADR-0150 D1/D3, ADR-0146 D2: an item is
// (package, name)). Entries overlay-type-own-item-bare-read-delete-refused and
// overlay-type-own-item-bare-save-refused made the read, the delete and the
// save naming no package count another package's own stored item as a holder;
// the per-item publish naming no package still took its address from the
// stored rows alone, which do not know the shipper, so it promoted a draft over
// the other package's own row. It now counts the holders the read counts and
// refuses naming both. The judgment is the read's, so it covers the types
// sealed against overlays as well as the three the save's entry names (their
// save naming no package answers 403 before it). No key is added, removed or
// re-shaped and no stored row changes shape, so no tombstone and no D2
// conversion. No relevance question: the move turns on which installed packages
// ship a name and which rows a deployment stores, which no question over one
// stack can name.
export const entry: SemanticMigration = {
  id: 'own-item-bare-publish-refused',
  surface:
    'The per-item publish naming no package (POST /api/v1/meta/TYPE/NAME/publish, and the in-process publishMetaItem '
    + 'with no packageId) of a dashboard, report, email_template, flow, action, hook, webhook, mapping, connector, '
    + 'permission, app, page, dataset, analytics_cube, book, tool, skill, agent, ai_context or knowledge_source, while '
    + 'a draft of the name is stored, for a name an enabled installed package ships while the environment stores an '
    + 'active row of it that is another package\'s own item: bound to a package that ships none of the name, is no shipper\'s '
    + 'customization pair, declares a namespace that differs from the namespace every shipper declares, does not '
    + 'depend on a shipper when the type is one a declared override applies to, is not of a name the platform requests '
    + 'by its bare spelling, and whose body declares no overrides. '
    + 'Only where the publish reaches its address judgment: a dashboard, report or email_template whose one shipper '
    + 'is read-only and whose customization pair can be ensured answered 403 NOT_OVERRIDABLE before this change and '
    + 'still does (ADR-0146 D11), and a locked item still answers 403 ITEM_LOCKED',
  replacement:
    'Name the package whose draft goes live: POST /api/v1/meta/TYPE/NAME/publish?package=ID (in process, pass '
    + 'packageId). That publish promotes that package\'s draft as before, and so does the package publish '
    + '(POST /api/v1/packages/ID/publish-drafts). A publish naming no package of such a name, which answered success '
    + 'and promoted the other package\'s draft, or a package-unbound draft, over that package\'s own row, now answers '
    + '409 RESOURCE_CONFLICT naming each holder in its message and promotes nothing; where the only draft stored was '
    + 'the shipper\'s it answered 404 NO_DRAFT and now answers the same 409. A package-unbound draft stored beside '
    + 'such a row belongs to neither package. To move it into one, in this order: copy its body; publish or discard '
    + 'any draft of the package whose row is stored, by naming that package; discard the package-unbound draft naming '
    + 'no package (DELETE /api/v1/meta/TYPE/NAME?state=draft); then save the body naming the package it is for. That '
    + 'discard answers 409 while the package whose row is stored holds a draft, one just saved from the body '
    + 'included, and while two or more packages have active rows of the name. For a flow, action, hook, webhook, '
    + 'mapping, connector, analytics_cube or agent it cannot remove the draft and answers 403 NOT_OVERRIDABLE, as '
    + 'before: save the body naming the package; the package-unbound draft stays stored, and no publish naming a '
    + 'package promotes it. A publish of a name no draft of which is stored still answers 404 '
    + 'NO_DRAFT, and a name one package alone holds, a package that holds only a draft of the name, and the draft of '
    + 'the environment\'s own overlay with no second holder publish as before.',
  reason:
    'Two packages hold the name, and the publish naming no package rewrote the item of the one whose row the '
    + 'environment stores, with a success, while the read and the save naming no package refused the same name. '
    + 'There is no mechanical rewrite: which package\'s draft a caller meant is a judgement about that caller.',
  acceptanceCriteria:
    'For every such row the publish reaches, in both registration orders, on a kernel bound to an environment and on '
    + 'one with none: POST /api/v1/meta/TYPE/NAME/publish naming no package answers 409 RESOURCE_CONFLICT naming both '
    + 'packages while any draft of the name is stored, and every active row and draft stays as it was, the '
    + 'environment\'s own overlay row included; and every caller that published the name without ?package= names the '
    + 'package it means.',
};
