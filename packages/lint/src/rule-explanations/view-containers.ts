// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── View container shape (`validate-view-containers.ts`) ───────────────────

export const VIEW_CONTAINER_SHAPE_EXPLANATION: RuleExplanation = {
  rule: 'view-container-shape',
  covers: 'what the stack views collection carries',
  paragraphs: [
    'The stack\'s `views:` collection carries view CONTAINERS (`defineView`): `{ list, listViews }`, ' +
      'both slots optional. A container with neither set is schema-valid, the loader expands no ' +
      'view from it, and the Console renders nothing for it (no switcher entry). A view holds lists ' +
      'only: a form is its own item under the stack\'s `forms:` (`defineForm`), and a container ' +
      'that still holds a `form` or `formViews` slot is refused by the parse at that key, not ' +
      'reported here as empty.',
    'A flat list-view object (`{ name, type, columns, data }` where the slots belong) and a ViewItem ' +
      'record (`viewKind` with `config`) are single views, not containers. `ViewSchema` is strict, ' +
      'so `defineStack` refuses either by name, and the registration loop refuses them too ' +
      '(`isViewContainerShaped`, 422 `INVALID_METADATA`): the stack schema, this rule and the loop ' +
      'hold `views:` to one container-only contract. This rule needs no parsed stack, so it speaks ' +
      'on the doors the parse never reaches: `os lint` on a raw config, ' +
      '`defineStack(config, { strict: false })` and direct API callers.',
    '`viewItems:` is the machine-assembled channel for non-container view artifacts in a ' +
      'runtime-assembled manifest (a package export, an environment artifact), never an authoring ' +
      'surface: the stack schema types it `never`, and a hand-authored one is reported here for the ' +
      'doors that do not parse. A standalone view is authored through the metadata door (App Studio or ' +
      '`PUT /api/v1/meta/view`), not in stack source.',
  ],
};
