// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for `face` on a navigation entry's `dataSource` (#41811). The
// key belongs to the page element's API binding and stays there; the navigation
// door took it only because it shared that schema, on `main` alone: no published
// release accepts it on a navigation entry. So no key is removed and there is no
// tombstone. There is no D2 conversion either: one would drop the key before the
// parse, and the author would never be told that it does nothing.
export const entry: SemanticMigration = {
  id: 'nav-item-data-source-face-refused',
  surface:
    'A navigation entry whose `dataSource` declares `face`. Judged at every navigation door: app navigation, app '
    + 'areas navigation, the children of any entry at any depth, and a navigation contribution items list.',
  replacement:
    'Delete `face` from that `dataSource`. Nothing changes on screen: a navigation entry is hidden until its read '
    + 'answers, so it never drew a face. On a page element `face` is unchanged.',
  reason:
    'Declared means enforced (ADR-0049). `face` says what a page element draws in its own place while its API '
    + 'binding loads or after it fails. A navigation entry draws nothing for its binding, and the console reads '
    + 'only `read` and `path` there, so `face` parsed, published and did nothing, with the author told nothing.',
  acceptanceCriteria:
    'No navigation entry declares `dataSource.face`; an app or a navigation contribution that does is refused '
    + 'with one `unrecognized_keys` issue at the entry\'s `dataSource`, which says to delete the key. An entry '
    + 'whose `dataSource` has no `face` parses exactly as before.',
  // No `relevantWhen`: a navigation item can sit in a package's
  // `manifest.navigationContributions[].items`, a carrier the `stack-declares`
  // vocabulary cannot name, so naming `apps` alone would prove a contributing
  // stack absent. The entry stays listed for every stack.
};
