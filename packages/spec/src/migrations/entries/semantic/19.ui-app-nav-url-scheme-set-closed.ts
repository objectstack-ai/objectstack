// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of one value set, not of a key: a `type: 'url'` app navigation
// entry's `url` opens only an `http://` / `https://` URL, a `mailto:` address
// or an in-app path that starts with a single `/` (`appNavUrlRefusal`,
// `ui/navigation-target.ts`), the scheme set the v18 url-target doors closed.
// No D2 conversion: no refused value has a mechanical equivalent, so the
// author chooses the address.
export const entry: SemanticMigration = {
  id: 'ui-app-nav-url-scheme-set-closed',
  surface:
    "the `url` of a `type: 'url'` navigation entry, in an app's `navigation`, an area's `navigation` or a "
    + "package's `navigationContributions[].items`, holding a value outside the navigation address rule: a "
    + 'scheme other than `http:`, `https:` or `mailto:` (`tel:` and every other included), `http:` or `https:` '
    + 'without the `//`, a protocol-relative `//host`, `/` followed by a backslash, a `./` path, a template that '
    + 'opens with `${`, a bare relative value with no leading `/`, a leading space or control character, a tab / '
    + 'line feed / carriage return anywhere, or the empty string',
  replacement:
    'an `http://` or `https://` URL, a `mailto:` address, or an in-app path that starts with a single `/` (such '
    + 'as `/apps/crm/lead`). ⛔ NOT mechanically convertible: a bare `help` may mean `/help` or an app-relative '
    + 'route, and a `tel:` entry has no admitted equivalent — the author chooses',
  reason:
    'The key was a free string, so an entry whose address the console does not open published clean. An app '
    + 'navigation address now opens only http, https, mailto or an in-app path: the spec refuses every other value '
    + 'at publish, and the console resolves an already-stored one to no link in every menu surface. No measured '
    + 'producer writes a refused value: every navigation url in this repository is an https URL or a rooted '
    + 'in-app path — so the entry is owed for addresses authored outside it.',
  acceptanceCriteria:
    "Every `type: 'url'` navigation entry carries a `url` that opens with `http://`, `https://` or `mailto:` "
    + '(case-insensitive) or starts with `/` (not `//`, not `/` followed by a backslash), with nothing before it '
    + 'and no tab, line feed or carriage return in it. Every admitted `url` parses byte-identically to before. '
    + '`os validate` reports nothing at `apps[].navigation[].url`, `apps[].areas[].navigation[].url`, '
    + '`manifest.navigationContributions[].items[].url` (or a nested `children[].url` under any of them).',
  // No `relevantWhen`: a url entry can sit in a package's
  // `manifest.navigationContributions`, a carrier the `stack-declares`
  // vocabulary cannot name, so naming `apps` alone would prove a contributing
  // stack absent. The entry stays listed for every stack.
};
