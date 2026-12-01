// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Page component props and print pages (`validate-component-props.ts`, `validate-print-page-blocks.ts`) ──

export const COMPONENT_PROPS_INVALID_EXPLANATION: RuleExplanation = {
  rule: 'component-props-invalid',
  covers: 'why a page component\'s props are refused',
  paragraphs: [
    'A page component\'s `properties` is an untyped bag at the parse, and the renderer spreads whatever ' +
      'it carries. Each type\'s typed props schema is its row in `ComponentPropsMap` ' +
      '(`@objectstack/spec/ui`), and this rule judges the bag against that row: a value the schema ' +
      'rejects is refused at the value\'s own path, and the verdict carries the schema\'s own account of ' +
      'what it expected. A key the schema does not declare at all is `component-props-unknown-key`\'s ' +
      'finding, not this one.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the metadata ' +
      'save door (Studio, REST, MCP), judged page by page — so the stack does not pass and the page does ' +
      'not save until its props are ones the schema accepts. A stored page keeps loading and serving: ' +
      'only its next save is judged.',
    'The fix belongs to the PAGE in almost every case: write the value the verdict asks for. Correct ' +
      'the schema instead only when the component really does honour what is written — then the ' +
      'declaration is what is wrong, and the change makes the declaration and the renderer agree.',
    'Two verdicts of this id carry their own fix. A RETIRED key is refused with its retirement\'s ' +
      'prescription, and the fix is the rename or removal it names, never a schema change: the props ' +
      'schema keeps a retired key only to refuse it, so re-declaring it would undo the retirement. And a ' +
      'block that reads its records from the node-level `dataSource` binding (`element:record_picker`, ' +
      '`element:number`, `element:repeater`) must name its object there — `dataSource: { object: NAME }`, ' +
      'a sibling of `type`, not a key inside `properties`, where a flat `object` is retired and read by ' +
      'nothing.',
  ],
};

export const PRINT_PAGE_BLOCK_UNPRINTABLE_EXPLANATION: RuleExplanation = {
  rule: 'print-page-block-unprintable',
  covers: 'which blocks a print page may hold',
  paragraphs: [
    'A page that declares `print` is a document, and a document prints only what it draws in full. So ' +
      'every block in it, at any depth — every region, a container\'s `children`, a card\'s `footer`, a ' +
      'tab or accordion panel — must come from the printable block subset the spec declares ' +
      '(`PRINTABLE_PAGE_COMPONENT_TYPES`, `@objectstack/spec/ui`). The subset is an allow list: a type ' +
      'the platform vocabulary does not declare at all, such as a plugin widget or an SDUI layout block, ' +
      'is refused too, because nothing answers for how it prints.',
    // Held equal to `PRINTABLE_PAGE_COMPONENT_TYPES` (`@objectstack/spec/ui`) by the rule's test.
    'The printable blocks: `page:section`, `page:card`, `page:footer`, `record:details`, ' +
      '`record:highlights`, `record:line_items`, `element:text`, `element:image`, `element:divider`, ' +
      '`element:definition-list`, `element:repeater`, `element:number`, `object-metric`.',
    'Every other declared type is refused for one of three reasons, and the verdict names the one for ' +
      'the block it reports: the block draws a window of its rows (a page, a `limit`, the nodes a viewer ' +
      'expanded), so a printed copy carries only part of the data; it lays itself out to the screen ' +
      '(docked panels, boards, canvases sized to the viewport); or it has no printable content of its ' +
      'own (a control, an input, shell chrome, a panel switcher, per-viewer state). A retired type is ' +
      'refused by name at the parse and reported by `component-type-unknown`, not here.',
    'It is an error on every authoring door — `os validate`, `os build`, `os lint` and the metadata ' +
      'save door (Studio, REST, MCP) — so the page does not validate or save until the block is ' +
      'replaced with a printable one or removed. A page that is not a document should not declare ' +
      '`print`: delete the declaration and the subset no longer applies.',
  ],
};
