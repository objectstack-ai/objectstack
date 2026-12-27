// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `component-node-invalid`'s user-facing sentence in the request's language
 * (#45095; the pattern `finding-user-text.test.ts` pins), rendered from the
 * rule's REAL finding in every platform locale.
 */

import { describe, expect, it } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { NESTED_COMPONENT_NODES_USER_TEXT } from './validate-nested-component-nodes.user-text.js';
import { COMPONENT_NODE_INVALID } from './validate-nested-component-nodes.js';

/** The advisory a page save answers with, for one block inside a card. */
const adviceFor = (block: Record<string, unknown>) => {
  const { advisories } = runRuntimeAuthoringRules({
    type: 'page',
    item: {
      name: 'sales_home',
      label: '销售看板',
      type: 'app',
      regions: [{ name: 'main', components: [{ type: 'page:card', properties: { children: [block] } }] }],
    },
  });
  const found = advisories.filter((f) => f.rule === COMPONENT_NODE_INVALID);
  expect(found).toHaveLength(1);
  return found[0]!;
};

describe('nested block setting user text', () => {
  it('has a sentence in every platform locale, merged into the finding catalog', () => {
    expect(Object.keys(NESTED_COMPONENT_NODES_USER_TEXT)).toEqual([COMPONENT_NODE_INVALID]);
    expect(Object.keys(NESTED_COMPONENT_NODES_USER_TEXT[COMPONENT_NODE_INVALID]!).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    expect(FINDING_USER_TEXT_CATALOG[COMPONENT_NODE_INVALID]).toBe(NESTED_COMPONENT_NODES_USER_TEXT[COMPONENT_NODE_INVALID]);
  });

  it.each([
    ['a named block, a misspelled setting', { type: 'element:text', id: '备注', properties: { content: 'x' }, clasName: 'a' }, ['备注', 'clasName', 'className']],
    ['a block with no name, a retired setting', { type: 'element:text', properties: { content: 'x' }, responsive: {} }, ['element:text', 'responsive', 'responsiveStyles']],
    ['a hidden block, by the wrong key', { type: 'element:text', id: '备注', properties: { content: 'x' }, visible: false }, ['备注', 'visible', 'visibleWhen']],
    ['a prop outside the properties', { type: 'element:text', id: '备注', content: 'x' }, ['备注', 'content']],
    ['a value the setting does not take', { type: 'element:text', id: '备注', properties: { content: 'x' }, style: { padding: 8 } }, ['备注', 'style.padding']],
    ['a block with neither name nor type', { clasName: 'a' }, ['clasName', 'className']],
  ])('names the page, the block and the setting in every locale: %s', (_what, block, names) => {
    const finding = adviceFor(block);
    const english = findingUserMessage(finding, ['en'])!;
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const sentence = findingUserMessage(finding, [tag])!;
      for (const name of ['销售看板', ...names]) expect(sentence, tag).toContain(name);
      expect(sentence, tag).not.toMatch(/undefined|\$\{|`|""|“”|「」|«»|„“/);
      expect(sentence, tag).not.toContain('sales_home');
      if (tag !== 'en') expect(sentence, tag).not.toBe(english);
    }
  });
});
