// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43131] The `record:details` section `{ group: '*' }`: the rest, i.e. every
 * field no other section of the block draws. Accepted once, alone, at any
 * position; each refusal says what to write instead. Every refusal row differs
 * from an accepted control by one key or one entry.
 */
import { describe, it, expect } from 'vitest';

import { ComponentPropsMap, SECTION_GROUPS_REMAINDER, isSectionGroupsRemainder } from './component.zod';
import { FormViewSchema } from './view.zod';

interface Found { path: string; message: string }
const issues = (schema: { safeParse: (v: unknown) => any }, input: unknown): Found[] => {
  const parsed = schema.safeParse(input);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue: { path: PropertyKey[]; message: string }) => ({ path: issue.path.join('.'), message: issue.message }));
};
const details = (sections: unknown[]): Found[] => issues(ComponentPropsMap['record:details'], { sections });

describe("a record:details section { group: '*' }", () => {
  it('is the section whose group is the bare *', () => {
    expect(SECTION_GROUPS_REMAINDER).toBe('*');
    expect(isSectionGroupsRemainder({ group: '*' })).toBe(true);
    expect(isSectionGroupsRemainder({ group: 'contact' })).toBe(false);
    expect(isSectionGroupsRemainder({ fields: ['a'] })).toBe(false);
    expect(isSectionGroupsRemainder('*')).toBe(false);
    expect(isSectionGroupsRemainder(null)).toBe(false);
  });

  it.each([
    ['alone', [{ group: '*' }]],
    ['last', [{ label: 'Identity', fields: ['name'] }, { group: 'contact' }, { group: '*' }]],
    ['first', [{ group: '*' }, { group: 'contact', columns: 2 }]],
    ['in the middle', [{ group: 'contact' }, { group: '*' }, { fields: ['name'] }]],
  ])('is accepted %s, and survives the parse', (_where, sections) => {
    expect(details(sections)).toEqual([]);
    const parsed = ComponentPropsMap['record:details'].parse({ sections }) as { sections: unknown[] };
    expect(parsed.sections).toContainEqual({ group: '*' });
  });

  it('a second one is refused at its own index, naming the first', () => {
    const found = details([{ group: '*' }, { group: 'contact' }, { group: '*' }]);
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe('sections.2');
    expect(found[0].message).toContain('already at sections[0]');
    expect(found[0].message).toContain('Remove this section');
  });

  it.each([
    ['name', 'rest'],
    ['label', 'More'],
    ['icon', 'star'],
    ['description', 'The rest'],
    ['collapsible', true],
    ['defaultCollapsed', true],
    ['columns', 2],
    ['hideEmpty', false],
    ['showBorder', false],
    ['headerColor', 'muted'],
    ['count', { field: 'tags' }],
  ])('`%s` beside it is refused at that key, with what to write', (key, value) => {
    const found = details([{ group: '*', [key]: value }]);
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe(`sections.0.${key}`);
    expect(found[0].message).toContain(`\`${key}\` cannot be written beside \`group: '*'\``);
    expect(found[0].message).toContain("it is written alone: `{ group: '*' }`");
    expect(found[0].message).toContain('give them a section of their own');
  });

  it('`fields` beside it is refused, an empty list included', () => {
    for (const fields of [['name'], []]) {
      const found = details([{ group: '*', fields }]);
      expect(found).toHaveLength(1);
      expect(found[0].path).toBe('sections.0.fields');
      expect(found[0].message).toContain('list them in a section of their own');
    }
  });

  it('a malformed key is still one located refusal, and says * exists', () => {
    for (const group of ['Contact Info', '**', '*x', '']) {
      const found = details([{ group }]).filter((i) => i.path === 'sections.0.group');
      expect(found, group).toHaveLength(1);
      expect(found[0].message).toContain("or '*' for every field no other section draws");
    }
  });

  it('a form section does not take it', () => {
    const found = issues(FormViewSchema, { type: 'simple', sections: [{ group: '*' }] });
    expect(found.some((i) => i.path === 'sections.0.group' && i.message.includes('snake_case'))).toBe(true);
    expect(issues(FormViewSchema, { type: 'simple', sections: [{ group: 'contact' }] })).toEqual([]);
  });
});
