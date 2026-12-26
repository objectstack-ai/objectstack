/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45872: what `{ group: '*' }` is told of the page's other
 * `record:details` blocks. Read off the metadata, so every place a page nests a
 * block is walked here; what the block then draws is pinned beside the renderer.
 */

import { describe, it, expect } from 'vitest';
import { withRestOfPage, type RestOfPage } from '../rest-of-page.js';

const details = (properties: Record<string, unknown>, node: Record<string, unknown> = {}) => ({ type: 'record:details', ...node, properties });
const HEAD = details({ sections: [{ group: 'head' }, { label: 'By name', fields: ['code', { field: 'owner' }] }] });
const REST = details({ sections: [{ group: 'more' }, { group: '*' }] });
const page = (...components: unknown[]) => ({ type: 'record', regions: [{ name: 'main', components }] });

/** What each `'*'` of a page was told, in page order; `undefined` for one told nothing. */
function told(tree: unknown): Array<RestOfPage | undefined> {
  const out: Array<RestOfPage | undefined> = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== 'object') return;
    const node = value as Record<string, unknown>;
    if (node.group === '*') out.push(node.restOfPage as RestOfPage | undefined);
    Object.values(node).forEach(walk);
  };
  walk(withRestOfPage(tree));
  return out;
}
const names = (rest: RestOfPage | undefined) => rest && { groups: rest.groups, fields: rest.fields };
const OF_HEAD = { groups: ['head'], fields: ['code', 'owner'] };

describe('withRestOfPage', () => {
  it('names the groups and the fields of the other block, on either side of it', () => {
    expect(told(page(HEAD, REST)).map(names)).toEqual([OF_HEAD]);
    expect(told(page(REST, HEAD)).map(names)).toEqual([OF_HEAD]);
  });

  it.each<[string, unknown]>([
    ['a tab', page({ type: 'page:tabs', properties: { items: [{ label: 'A', children: [] }, { label: 'B', children: [HEAD] }] } }, REST)],
    ['an accordion', page({ type: 'page:accordion', properties: { items: [{ label: 'A', children: [HEAD] }] } }, REST)],
    ['a card in a container', page({ type: 'page:section', properties: { children: [{ type: 'page:card', properties: { children: [HEAD] } }] } }, REST)],
    ["a card's footer", page({ type: 'page:card', properties: { children: [], footer: [HEAD] } }, REST)],
    ["a stored card's body", page({ type: 'page:card', properties: { body: [HEAD] } }, REST)],
    ['another region', { type: 'record', regions: [{ name: 'main', components: [REST] }, { name: 'aside', components: [HEAD] }] }],
    ['a page of children', { type: 'page', children: [HEAD, { type: 'flex', children: [REST] }] }],
    ['flat blocks', page({ type: 'record:details', sections: HEAD.properties.sections }, { type: 'record:details', sections: [{ group: '*' }] })],
  ])('finds the other block in %s', (_where, tree) => {
    expect(told(tree).map(names)).toEqual([OF_HEAD]);
  });

  it('counts the body a block draws with no sections: its fields, else the highlight fields', () => {
    expect(told(page(details({ fields: ['code'] }), REST))[0]).toMatchObject({ groups: [], fields: ['code'], highlightFields: false });
    expect(told(page(details({}), REST))[0]).toMatchObject({ groups: [], fields: [], highlightFields: true });
    expect(told(page(HEAD, REST))[0]).toMatchObject({ highlightFields: false });
  });

  it('counts a block that shows the same record, not one bound to another', () => {
    const bound = (sections: unknown[], limit = 1) =>
      details({ sections }, { dataSource: { object: 'customer', filter: { id: 'C1' }, limit } });
    expect(told(page(bound([{ group: 'head' }]), REST))).toEqual([undefined]);
    // Nor the other way round; two blocks with one binding show one record.
    expect(told(page(HEAD, bound([{ group: '*' }])))).toEqual([undefined]);
    expect(told(page(bound([{ group: 'head' }]), bound([{ group: '*' }]))).map(names)).toEqual([{ groups: ['head'], fields: [] }]);
    expect(told(page(bound([{ group: 'head' }], 2), bound([{ group: '*' }])))).toEqual([undefined]);
  });

  it("tells a later '*' of the earlier ones, with what decides whether the reader sees them", () => {
    const gate = "record.kind == 'a'";
    const first = details({ sections: [{ group: '*' }], requiredPermissions: ['see_it'] }, { visibleWhen: gate });
    const tab = { type: 'page:tabs', properties: { items: [{ label: 'A', visibleWhen: 'false', children: [first] }] } };
    const [one, two] = told(page(tab, REST));
    expect(one?.earlier).toEqual([]);
    expect(two?.earlier).toEqual([{ conditions: ['false', gate], requiredPermissions: ['see_it'] }]);
  });

  it('returns a page it has nothing to tell as it is, and changes no input', () => {
    const lone = page(REST, { type: 'record:related_list', properties: {} });
    expect(withRestOfPage(lone)).toBe(lone);
    const none = page(HEAD, details({ sections: [{ group: 'more' }] }));
    expect(withRestOfPage(none)).toBe(none);

    const authored = page(HEAD, REST);
    const before = JSON.stringify(authored);
    const drawn = new Map<object, object>();
    const out = withRestOfPage(authored, drawn);
    expect(JSON.stringify(authored)).toBe(before);
    // An untouched block keeps its identity; the changed one is found under its own.
    expect(out.regions[0].components[0]).toBe(HEAD);
    expect(drawn.get(REST)).toBe(out.regions[0].components[1]);
    expect(drawn.has(HEAD)).toBe(false);
  });

  it('a container that holds itself does not hang it', () => {
    const loop: Record<string, unknown> = { type: 'page:section', properties: {} };
    (loop.properties as Record<string, unknown>).children = [HEAD, loop];
    expect(told.bind(null, page(HEAD))).not.toThrow();
    expect(() => withRestOfPage(page(loop, REST))).not.toThrow();
  });
});
