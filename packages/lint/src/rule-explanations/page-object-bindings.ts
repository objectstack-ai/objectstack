// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Page object bindings (`validate-page-object-bindings.ts`) ────────────────

/** Where a page names an object, the half the two ids share. */
const PAGE_BINDING_SCOPE =
  'Judged once per block and object, at the key that names it: a block\'s own object at `dataSource.object`, ' +
  '`objectName`, `data.object`, an `element:*` block\'s `object` or a line panel\'s `childObject`, whichever its ' +
  'renderer reads; the other objects a block names (a master-detail line\'s `childObject`, an Add picker\'s ' +
  '`object`, `parentDataSource.object`, a reference rail\'s entries, a line panel\'s `parentObject`); and the ' +
  'page\'s own `object`, `interfaceConfig.source` and `record.object`, where one object is reported once, at the ' +
  'first key that names it. A block that inherits the page\'s object is not reported again. The block\'s fields stay ' +
  'unjudged while its object does not resolve. Not judged: a component type the page field check does not read, rows written into ' +
  'the page, a block that reads an API and names no object, a draft save, and a stored page until its next save.';

/** The save's one exception, the same for both ids. */
const LEFT_OUT_WHEN_ABSENT =
  'One exception at the save, on a record page (`type: \'record\'`, bound to an `object`): a related list ' +
  '(`record:related_list`), or an entry of a reference rail (`record:reference_rail`), on an object that no installed ' +
  'package holds is accepted, because the Console leaves it out of a record page. The whole list is left out, so its ' +
  'Add picker\'s object and its `parentDataSource.object` are not reported then either. So the record page of an app ' +
  'can list an object of a module that is not installed. On any other page the same list is refused.';

export const PAGE_OBJECT_OUTSIDE_CLOSURE_EXPLANATION: RuleExplanation = {
  rule: 'page-object-outside-closure',
  covers: 'which objects a page may show',
  paragraphs: [
    'A page written into a package is judged against that package\'s closure, never the whole deployment: the ' +
      'package\'s own objects, the objects of the packages its manifest declares in `dependencies`, platform ' +
      'objects, and objects published at run time that carry no package. The declared `dependencies` bound what the ' +
      'package MAY reference, so a block on any other object is refused (`422`), whether the object belongs to a ' +
      'package the manifest never declared or exists nowhere. It is the verdict a list view, a form, a flow trigger ' +
      'and a dataset get for the same reference. A customization package (`<base>.custom`) reaches what its app ' +
      'reaches.',
    LEFT_OUT_WHEN_ABSENT,
    PAGE_BINDING_SCOPE,
    '`os validate`, `os build` and `os lint` report it as a warning when another package of the same artifact holds ' +
      'the object and this one does not declare it: the page works where both are installed, and its next save into ' +
      'the package may be refused.',
    'An object of the page\'s own package that is still a draft is refused under this id too, and the message says so: ' +
      'publish the object before the page, or together with it.',
    'To fix it for any other object, declare a dependency on the package that defines it in the `dependencies` of the written ' +
      'package\'s manifest, or bind the block to an object inside the closure. Where that package already depends on ' +
      'this one, the page belongs in that package instead.',
  ],
};

export const PAGE_OBJECT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'page-object-unknown',
  covers: 'when a page\'s object counts as missing',
  paragraphs: [
    'A page saved with no package named is judged against every object the deployment serves: every installed ' +
      'package\'s, enabled or not, the platform\'s, and the objects published at run time. An object that is still a ' +
      'draft is not among them, unless the same publish carries it. A block bound to an object missing from that ' +
      'set shows nothing, so the save is refused (`422`).',
    LEFT_OUT_WHEN_ABSENT,
    PAGE_BINDING_SCOPE,
    '`os validate`, `os build` and `os lint` see one stack. An object that neither the stack, its `packages[]` nor ' +
      'the platform defines is an error when nothing else could hold it. It is an `info` line, which `--strict` does ' +
      'not count, when the manifest declares a dependency the command did not load, or the config loads a plugin of ' +
      'your own: that package may define the object. A platform-prefixed name (`sys_…`) no known package registers is ' +
      'a warning, because a third-party package may register it. A stack that declares no object at all is not judged.',
    'To fix it, bind the block to an object that exists, or publish the object before the page (a "Publish ' +
      'all" that carries both publishes both). When the name is a typo, the `fix:` line names the nearest object.',
  ],
};
