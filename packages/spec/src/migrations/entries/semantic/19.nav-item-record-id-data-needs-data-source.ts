// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The `recordId` sibling of `nav-item-visible-data-needs-data-source`: a
// narrowing of a navigation entry's accept set, no key removed. No D2
// conversion: which endpoint selects the record is the author's decision.
export const entry: SemanticMigration = {
  id: 'nav-item-record-id-data-needs-data-source',
  surface:
    "the `recordId` of a `type: 'object'` navigation entry that writes `{data}` while the same entry declares no "
    + "`dataSource`, in an app's `navigation`, an area's `navigation`, the `children` of any entry at any depth, or a "
    + "package's `navigationContributions[].items`",
  replacement:
    "Declare a `dataSource` on that entry (`{ provider: 'api', read: { url }, path }`), with `path` pointing at the "
    + 'record\'s id; or, where the entry is meant to open the list, remove `recordId`. A group\'s `dataSource` is not '
    + 'shared with its children. An entry that read a context selector named `data` writes that selector\'s new id '
    + 'instead (see `app-context-selector-id-data-reserved`).',
  reason:
    "`{data}` is the value an entry's own `dataSource` selects. An entry that wrote it without one parsed and passed "
    + '`os validate`; the console looked for a context selector with the id `data`, found none, and opened the '
    + "object's whole list from an entry meant for one record, with the author told nothing. Now refused at the "
    + "entry's own `recordId`, with the fix in the message. Not convertible: only the author knows which record the "
    + 'entry was meant to open.',
  acceptanceCriteria:
    'Every navigation entry whose `recordId` contains `{data}` declares a `dataSource` of its own, and `os validate` '
    + 'reports no `custom` issue at a navigation entry\'s `recordId`. An entry with a `dataSource`, and an entry whose '
    + '`recordId` is a literal id or reads another template variable, parses byte-identically to before. Census at the '
    + 'time of the change: no authored navigation entry in this repository or in HotCRM is refused.',
  // No `relevantWhen`: an object entry can sit in a package's
  // `manifest.navigationContributions`, a carrier the `stack-declares`
  // vocabulary cannot name, so naming `apps` alone would prove a contributing
  // stack absent. The entry stays listed for every stack.
};
