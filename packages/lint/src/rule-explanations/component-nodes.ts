// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── The node keys of a nested page component (`validate-nested-component-nodes.ts`) ──

export const COMPONENT_NODE_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'component-node-invalid',
  covers: 'the settings of a page block inside another block',
  paragraphs: [
    'A page component has a closed set of keys of its own, beside `type` and `properties`: `id`, `label`, ' +
      '`visibleWhen`, `dataSource`, `className`, `style`, `responsiveStyles` and `aria`. Directly in a region ' +
      'or a slot, the page parse refuses any other key, a retired one, and a value a key does not take. A ' +
      'component inside a container (`properties.children`, a card\'s `footer`, a tab\'s `items[].children`) ' +
      'is not reached by that parse, so the same mistake was saved there without a word.',
    'This rule judges the nested component with the same schema and reports what it refuses, at the path of ' +
      'the key. The verdict is the schema\'s own: the nearest known spelling, or a retired key\'s prescription. ' +
      'A nested `type` and the contents of `properties` are other rules\' findings (`component-type-unknown`, ' +
      '`component-props-unknown-key`, `component-props-invalid`).',
    'It is a warning at every door, so the page still validates, builds and saves. Correct the name, move a ' +
      'prop into `properties`, or delete the key. A widget your project registers may read a key of its own ' +
      'straight off a nested node; write that key inside `properties` instead, which reaches the widget at ' +
      'every position, while the node key is refused as soon as the widget stands directly in a region.',
  ],
};
