import { describe, it, expect } from 'vitest';
import { collectionHeading, type CollectionHeadingInput } from './collectionHeading';

// objectstack#41075 — the lookups the heading reads, as the session's
// translation layer answers them. Rendering is pinned in
// `MasterDetailForm.groupPlacement-35889.test.tsx`; this pins the order and the
// two translated reads.
const base: CollectionHeadingInput = {
  childObject: 'customer_demand',
  relationshipField: 'customer',
  parentObjectName: 'customer',
  parentFieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'demand', label: 'Product demand', relatedList: 'customer_demand' }],
  childDef: { label: 'Demand', pluralLabel: 'Demands' },
  language: 'en',
  sectionLabel: (_object, _key, fallback) => fallback,
  objectPluralLabel: (def) => def.label,
  fallback: 'Line Items',
};

describe('collectionHeading (objectstack#41075)', () => {
  it('reads the group label through the form\'s section translation, keyed by the parent and the group', () => {
    const asked: string[] = [];
    const heading = collectionHeading({
      ...base,
      sectionLabel: (object, key, fallback) => {
        asked.push(`${object}.${key}`);
        return key === 'demand' ? '产品需求' : fallback;
      },
    });
    expect(heading).toBe('产品需求');
    expect(asked).toEqual(['customer.demand']);
  });

  it('a group naming the list as object.field places it too', () => {
    const heading = collectionHeading({
      ...base,
      parentFieldGroups: [{ key: 'demand', label: 'Product demand', relatedList: 'customer_demand.customer' }],
    });
    expect(heading).toBe('Product demand');
  });

  it('a group naming another list does not head this one: the child\'s plural label', () => {
    const heading = collectionHeading({
      ...base,
      parentFieldGroups: [{ key: 'rivals', label: 'Competitors', relatedList: 'customer_competitor' }],
    });
    expect(heading).toBe('Demands');
  });

  it('an unserved child name asks the bundle\'s plural, and nothing found falls back', () => {
    const noGroups = { ...base, parentFieldGroups: undefined, childDef: undefined };
    expect(collectionHeading({ ...noGroups, objectPluralLabel: () => '需求' })).toBe('需求');
    expect(collectionHeading({ ...noGroups, objectPluralLabel: () => '' })).toBe('Line Items');
  });

  it('no child object: the fallback', () => {
    expect(collectionHeading({ ...base, childObject: undefined })).toBe('Line Items');
  });
});
