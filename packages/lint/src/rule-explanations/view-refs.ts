// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── View references (`lint-view-refs.ts`) ──────────────────────────────────

export const VIEW_REF_NAV_VIEW_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'view-ref-nav-view-missing',
  covers: 'how a navigation viewName is resolved',
  paragraphs: [
    'An app navigation entry\'s `viewName` names a list view of its object, and an unresolvable name ' +
      'does not fail: the console falls back to the object\'s default view, else its first list ' +
      'view, and keeps the entry\'s authored label and icon. The sidebar reads correctly while ' +
      'opening the wrong view, `os validate` and `os build` stay green, and renaming a list view ' +
      'silently degrades every entry that points at it; the console\'s only signal is a ' +
      'browser-console warning.',
    'The name is matched the way the console\'s `resolveViewId` matches it, in all three ' +
      'directions: the exact id, a short name retried as `OBJECT.NAME`, and a qualified name ' +
      'retried with the `OBJECT.` prefix stripped. `all` is not special-cased: it resolves only ' +
      'when the object declares it. A name that resolves to a FORM view of the object is still ' +
      'reported, because the object\'s view switcher never offers one. The verdict quotes at most ' +
      'three of the object\'s list views.',
    'An error where the object\'s own list views are known, and it fires only when this stack, or a ' +
      'package in the same artifact (`packages[]`), declared a non-empty list-view namespace for the ' +
      'object; a list view of any of them resolves. The own list views of a platform object, such as ' +
      '`sys_task`, resolve too. `requiresObject` says that another package provides the object, never ' +
      'that the view name is right, so such an entry is judged as well. When that package is neither ' +
      'in the artifact nor one of the open platform\'s, the finding is a warning: the package may ' +
      'declare the view, and then there is nothing to change.',
    'Skipped: an object neither this stack nor its artifact gives an expandable list view, an object ' +
      'of such an unseen package that only a sibling package gives a list view, an interpolated name, ' +
      'and an entry with `recordId` (the schema ignores `viewName` there). A view saved at runtime, ' +
      'or given to the object by a package outside the artifact, is invisible to any author-time pass.',
  ],
};

export const VIEW_KEY_COLLISION_EXPLANATION: RuleExplanation = {
  rule: 'view-key-collision',
  covers: 'what a renamed view key does to its references',
  paragraphs: [
    'The list views of a view container share one `OBJECT.KEY` namespace when it is expanded, and ' +
      'the default `list` claims `OBJECT.default`. A colliding key is renamed — `OBJECT.KEY` becomes ' +
      '`OBJECT.KEY_2` — so the registry key stays unique, and every reference to the requested name ' +
      'resolves to the OTHER view: a navigation `viewName`, or a `type: \'form\'` action target that ' +
      'names the list by mistake.',
    'A view holds lists only from protocol 19: a form is a `form` item under `forms:`, keyed by its ' +
      'own `name`, so no form takes part in this namespace and no rename here moves a form.',
    'A warning, not an error: the rename alone breaks something only when the name is referenced, ' +
      'and a reference that lands on the wrong kind of view is reported on its own, by ' +
      '`view-ref-form-target-kind` or `view-ref-nav-view-missing`.',
  ],
};
