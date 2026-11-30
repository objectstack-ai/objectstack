// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of who may write three keys, not of any key's shape: ADR-0146
// D10 gives an extended object's whole arrangement (`fieldGroups`,
// `relatedLists`, `actionLayout` on an object extension) to the object's paired
// `.custom` package. The registry fold already served only the pair (`pairsOf`
// of the owner); the doors judged the writer by its `.custom` suffix alone, so a
// `.custom` package that is not the object's pair was saved, published and
// installed, and then never applied. The maintainer's ruling on that,
// verbatim: 「保存和安装都拒绝」. The doors that can read the installed packages
// now ask the fold's own lookup and refuse that writer, naming the pair. No key
// is added, removed or re-shaped and no stored row is rewritten, so no
// tombstone and no D2 conversion; a stored row is not re-judged at boot and
// its next save is refused until the key is removed. No relevance question:
// whether a `.custom` package is an object's pair turns on what the installed
// packages declare, which no question over one stack can name. The keys exist
// on an extension only in the 19 prerelease, so no stable release admits what
// is refused here.
export const entry: SemanticMigration = {
  id: 'non-pair-custom-arrangement-refused',
  surface:
    'An object extension in a `.custom` package that is not the extended object\'s pair (the `.custom` package of '
    + 'the App the object\'s owner belongs to, or a per-package pair an earlier version created for the owner while '
    + 'it is installed) writing `fieldGroups`, `relatedLists` or `actionLayout`: at the save, publish, restore and '
    + 'draft-promotion doors (`PUT /api/v1/meta/object_extension/OBJECT?package=PKG.custom`, the MCP draft door, a '
    + 'package duplicate) and at the marketplace install. `os validate` / `os build`, a code-defined stack booted '
    + 'without them and a stack that names no package id are not judged.',
  replacement:
    'Write the key into the object\'s pair, the package the refusal names in its first sentence (its ensure door, '
    + '`POST /api/v1/packages/BASE/ensure-customization`, creates it), or remove the key and place what the package '
    + 'brings with `place` (an action it brings, by the action\'s own `locations` and `order`).',
  reason:
    'The registry merge applies only the object\'s pair\'s arrangement and skips any other `.custom` package\'s with '
    + 'one boot-log line, so the save and the install answered success for an arrangement nobody would ever see. The '
    + 'doors that can read the installed packages now ask the merge\'s own pair lookup: the save, publish, restore '
    + 'and draft promotion answer `400 VALIDATION_ERROR`, the install `422 VALIDATION_ERROR` with nothing installed, '
    + 'one issue per key. An older per-package pair is still admitted on its own package\'s objects, and at install a '
    + 'package the same artifact delivers counts as installed. There is no mechanical rewrite: which package should '
    + 'hold an arrangement is a judgement about that package.',
  acceptanceCriteria:
    'For every `.custom` package whose object extensions write `fieldGroups`, `relatedLists` or `actionLayout`, '
    + 'each extended object\'s pair is that package (GET /api/v1/packages/BASE/customizations lists the pair\'s '
    + '`arrangements`), or the key is gone from the extension; the package then saves, publishes and installs with '
    + 'no VALIDATION_ERROR naming another package as the object\'s pair.',
};
