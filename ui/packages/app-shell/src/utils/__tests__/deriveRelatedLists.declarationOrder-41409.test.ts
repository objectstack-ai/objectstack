/**
 * objectstack#41409 — with no `relatedLists`, the record page's related-list
 * tabs follow ONE discovery order: the child objects in the order the stack
 * serves them, and each child's FK fields in its field order. The
 * relationship's type (`master_detail` vs `lookup`) orders nothing: layout is
 * declared on the parent (`relatedLists`), never derived from a field's type.
 *
 * The lead fixture is the card's own: a parent whose `lookup` child is
 * declared BEFORE its `master_detail` child. Under the retired owned-first
 * split the master-detail tab came first; in discovery order the lookup tab
 * does.
 */
import { describe, it, expect } from 'vitest';
import { deriveRelatedLists } from '../deriveRelatedLists';

const project = { name: 'project', label: 'Project', fields: { name: { type: 'text' } } };
// Declared first: a plain lookup child.
const expense = { name: 'expense', label: 'Expense', fields: { project: { type: 'lookup', reference: 'project' } } };
// Declared second: an owned (master-detail) child.
const milestone = { name: 'milestone', label: 'Milestone', fields: { project: { type: 'master_detail', reference: 'project' } } };
// One child holding both kinds, the lookup field first in its field order.
const contract = {
  name: 'contract',
  label: 'Contract',
  fields: {
    referred_by: { type: 'lookup', reference: 'project', label: 'Referred By' },
    project: { type: 'master_detail', reference: 'project', label: 'Project' },
  },
};

const ids = (lists: ReturnType<typeof deriveRelatedLists>) => lists.map((r) => `${r.childObject}.${r.referenceField}`);

describe('related lists follow discovery order, not the relationship type (objectstack#41409)', () => {
  it('a lookup child declared before a master-detail child gives the lookup tab first', () => {
    expect(ids(deriveRelatedLists(project, [project, expense, milestone]))).toEqual([
      'expense.project',
      'milestone.project',
    ]);
  });

  it('the order follows the registry: the same two children served the other way round swap', () => {
    expect(ids(deriveRelatedLists(project, [project, milestone, expense]))).toEqual([
      'milestone.project',
      'expense.project',
    ]);
  });

  it("within one child, its FK fields keep the child's field order whatever their type", () => {
    expect(ids(deriveRelatedLists(project, [project, contract, expense, milestone]))).toEqual([
      'contract.referred_by',
      'contract.project',
      'expense.project',
      'milestone.project',
    ]);
  });

  it('isOwned stays on the descriptor: it describes the relationship and orders nothing', () => {
    const out = deriveRelatedLists(project, [project, expense, milestone]);
    expect(out.map((r) => [r.childObject, r.isOwned])).toEqual([
      ['expense', false],
      ['milestone', true],
    ]);
  });

  it('a declared relatedLists is unaffected: its named lists come in its own order', () => {
    const declared = { ...project, relatedLists: ['milestone', 'expense'] };
    expect(ids(deriveRelatedLists(declared, [project, expense, milestone]))).toEqual([
      'milestone.project',
      'expense.project',
    ]);
    const reversed = { ...project, relatedLists: ['expense', 'milestone'] };
    expect(ids(deriveRelatedLists(reversed, [project, milestone, expense]))).toEqual([
      'expense.project',
      'milestone.project',
    ]);
  });

  it('a declared relatedLists keeps its unnamed body tables after the named lists, in discovery order', () => {
    // Both children are body tables (a group of the parent places each, the
    // lookup too: objectstack#41413); neither is named, so both follow the one
    // named list, as discovered.
    const audit = { name: 'audit', label: 'Audit', fields: { project: { type: 'lookup', reference: 'project' } } };
    const parent = {
      ...project,
      fieldGroups: [{ key: 'plan', relatedList: 'milestone' }, { key: 'audit', relatedList: 'audit' }],
      relatedLists: ['expense'],
    };
    expect(ids(deriveRelatedLists(parent, [project, audit, expense, milestone]))).toEqual([
      'expense.project',
      'audit.project',
      'milestone.project',
    ]);
  });
});
