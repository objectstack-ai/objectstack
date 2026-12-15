/**
 * objectstack#41411 — the synthesized tab row under a `relatedLists` holding
 * `'*'`: every related tab no entry names sits at `'*'`, an unlisted
 * attachments tab is drawn as the undeclared row draws it, and `['*']` is the
 * undeclared row itself. Each case's control is the same list without `'*'`.
 */
import { describe, it, expect } from 'vitest';
import { buildDefaultTabs, type ObjectDefLike } from '../buildDefaultPageSchema';

const props = (node: any): Record<string, any> => node?.properties ?? {};
const tabItems = (node: any): any[] => props(node).items ?? [];

const def = (relatedLists: unknown[] | undefined): ObjectDefLike => ({
  name: 'lead',
  label: 'Lead',
  fields: { name: { type: 'text', label: 'Name' } },
  enable: { files: true },
  ...(relatedLists ? { relatedLists } : {}),
} as ObjectDefLike);

const related = [
  { objectName: 'note', relationshipField: 'lead_id' },
  { objectName: 'task', relationshipField: 'lead_id' },
  { objectName: 'event', relationshipField: 'lead_id' },
];
const values = (d: ObjectDefLike) =>
  tabItems(buildDefaultTabs(d, { related, approvals: { count: 1 } })).map((t: any) => t.value);

describe("the tab row under relatedLists '*' (objectstack#41411)", () => {
  it("['*'] draws the row no relatedLists draws", () => {
    expect(values(def(['*']))).toEqual(values(def(undefined)));
    expect(values(def(['*']))).toEqual([
      'details', 'related:note.lead_id', 'related:task.lead_id', 'related:event.lead_id', 'attachments', 'approvals', 'timeline',
    ]);
  });

  it("[{ list: 'task', label }, '*'] puts task first, then the rest, then the built-ins", () => {
    expect(values(def([{ list: 'task', label: 'To do' }, '*']))).toEqual([
      'details', 'related:task.lead_id', 'related:note.lead_id', 'related:event.lead_id', 'attachments', 'approvals', 'timeline',
    ]);
    // Control: without '*' an unlisted attachments tab is not drawn.
    expect(values(def([{ list: 'task', label: 'To do' }]))).not.toContain('attachments');
  });

  it('entries after * follow the remaining tabs; listed built-ins keep their entries', () => {
    expect(values(def(['sys_activity', 'event', '*', 'note']))).toEqual([
      'details', 'timeline', 'related:event.lead_id', 'related:task.lead_id', 'related:note.lead_id', 'attachments', 'approvals',
    ]);
  });
});
