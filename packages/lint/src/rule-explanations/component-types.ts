// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Page component types (`validate-component-types.ts`) ────────────────────

export const COMPONENT_TYPE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'component-type-unknown',
  covers: 'which component types the platform vocabulary closes',
  paragraphs: [
    '`PageComponentSchema.type` accepts a standard component type or any string, so an arbitrary ' +
      'string parses — on purpose: plugin widgets (`mcp:connect-agent`), kebab SDUI blocks (`flex`, ' +
      '`page-header`) and dot shapes (`custom.widget`) depend on that open arm. What it also ' +
      'swallowed was a typo inside the spec\'s OWN namespaces: `global:serch` validated clean on every ' +
      'authoring command, and the console drew the component-placeholder scaffold in front of the end ' +
      'user.',
    'So a `type` inside a namespace the standard vocabulary populates (derived from the enum, never ' +
      'restated) must be a type the spec answers for — an enum member, a `ComponentPropsMap` row or a ' +
      'registered string-arm type — and the verdict names the closest declared spellings. A type ' +
      'outside those namespaces is untouched. It was an error from birth because the in-repo page ' +
      'corpus was measured clean first. A source-authored (`kind: \'react\'`) page is not walked.',
    'A custom component registered by your own plugin belongs in its own namespace (`my-plugin:…`), so it ' +
      'cannot be mistaken for platform vocabulary: a reserved namespace is closed to it.',
    'A RETIRED type (`RETIRED_PAGE_COMPONENT_TYPES`) is reported by exact name, before the namespace ' +
      'check, because a retirement can take its namespace with it: `user:profile` was the `user:` ' +
      'namespace\'s only member. The verdict quotes the head of the retirement\'s prescription and the ' +
      '`fix:` line its "delete the …" sentence; the page cannot validate or publish while the node is ' +
      'present. The whole prescription — what replaces the type, or that nothing does — is the parse door\'s ' +
      'refusal of the same name, which `os validate` and `os build` print, and the kept ' +
      '`ComponentPropsMap` row carries it too: one copy, never restated here.',
  ],
};
