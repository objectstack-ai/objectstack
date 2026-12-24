// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { AUTHORING_RULES } from './authoring-rules.js';
import { EVERY_STACK_KEY, recordStackReads, subjectCollection, subjectExtensions } from './subject-reads.js';

const STACK = { objects: [{ name: 'a' }], views: [{ name: 'v' }] };

describe('recordStackReads', () => {
  it('tells a walked collection from any other read, and hands out the same value for both', () => {
    const { stack, resolved, walked } = recordStackReads(STACK);
    expect(subjectCollection(stack, 'views')).toBe(STACK.views);
    expect(stack.objects).toBe(STACK.objects);
    expect([...walked]).toEqual(['views']);
    expect([...resolved]).toEqual(['objects']);
  });

  it('a key read both ways is recorded both ways', () => {
    const { stack, resolved, walked } = recordStackReads(STACK);
    subjectCollection(stack, 'objects');
    void stack.objects;
    expect(walked.has('objects') && resolved.has('objects')).toBe(true);
  });

  it('records a presence test, an own-property probe and an enumeration as plain reads', () => {
    const { stack, resolved } = recordStackReads(STACK);
    void ('flows' in stack);
    void Object.prototype.hasOwnProperty.call(stack, 'apps');
    void { ...stack };
    expect([...resolved]).toEqual(expect.arrayContaining(['flows', 'apps', EVERY_STACK_KEY]));
  });

  it('off a recording stack, a walked read is the plain read', () => {
    expect(subjectCollection(STACK, 'views')).toBe(STACK.views);
    expect(subjectCollection(STACK, 'flows')).toBeUndefined();
    expect(subjectExtensions({ packages: [], objects: [] })).toEqual({ packages: [], objectExtensions: undefined });
  });
});

describe('the parts of an authoring rule', () => {
  const FAULTY = {
    objects: [{ name: 'a', label: 'A', fields: { t: { type: 'text', label: 'T' }, f: { type: 'formula', label: 'F', expression: '1 +' } } }],
    views: [{ name: 'v', list: { type: 'grid', columns: ['nope'], data: { provider: 'object', object: 'a' }, bulkActionDefs: [{ name: 'go', label: 'Go', confirmText: '{{ nope }}' }] } }],
    apps: [{ name: 'x', label: 'X', navigation: [{ id: 'n', type: 'dashboard', label: 'D', dashboardName: 'none' }] }],
  };
  const said = (findings: readonly unknown[]) => findings.map((f) => JSON.stringify(f));

  it('members report together exactly what the entry reports', () => {
    const entries = AUTHORING_RULES.filter((rule) => rule.members);
    expect(entries.map((rule) => rule.name)).toContain('validateReferenceIntegrity');
    for (const rule of entries) {
      const whole = said(rule.run(FAULTY, {}));
      expect(whole.length).toBeGreaterThan(0);
      expect(said(rule.members!.flatMap((member) => [...member.run(FAULTY, {})]))).toEqual(whole);
    }
  });

  it('a pass reports nothing the entry does not', () => {
    for (const rule of AUTHORING_RULES.filter((entry) => entry.passes)) {
      const whole = said(rule.run(FAULTY, {}));
      const passes = said(rule.passes!.flatMap((pass) => [...pass.run(FAULTY, {})]));
      expect(passes.length).toBeGreaterThan(0);
      expect(passes.filter((finding) => !whole.includes(finding))).toEqual([]);
    }
  });
});
