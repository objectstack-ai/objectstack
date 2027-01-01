// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A stored approver that still has the retired `organization` (ADR-0105 D9), in
 * the flow inspector's approver lists. Editing beside the key keeps it, so the
 * save is what refuses it, with the sentence that says what to change; it is
 * shown on the approver that has it, and only the author takes it away.
 *
 * Driven on the columns the engine publishes (the installed contract's own JSON
 * Schema) and on the offline table, which the panel draws until they arrive.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { z } from 'zod';
import { ApprovalNodeConfigSchema, FlowSchema } from '@objectstack/spec/automation';

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { FlowNodeInspector } from './FlowNodeInspector';
import type { MetadataSelection } from '../preview-registry';
// Pays these lazy first loads at collection, never inside a clocked case.
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

const META_PREFIX = '/api/v1/meta/';
const ACTIONS_ROUTE = '/api/v1/automation/actions';
const configSchema = z.toJSONSchema(ApprovalNodeConfigSchema, { io: 'input' });
let engineAnswers = true;

beforeEach(() => {
  engineAnswers = true;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input && typeof input === 'object' && 'url' in input ? (input as { url: unknown }).url : input);
    const route = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!;
    const answer = (status: number, body: unknown) => ({ ok: status === 200, status, headers: new Headers(), json: async () => body });
    if (route === ACTIONS_ROUTE && engineAnswers) {
      return answer(200, { data: { actions: [{ type: 'approval', name: 'Approval', configSchema }] } });
    }
    if (route.startsWith(META_PREFIX)) return answer(200, { type: route.slice(META_PREFIX.length), items: [] });
    return answer(404, {});
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Config = Record<string, unknown>;
const STORED = { type: 'field', value: 'owner_id', group: 'finance', organization: '$root' };
const PLAIN = { type: 'field', value: 'lead_id', group: 'plant' };

const flowWith = (config: unknown) => ({
  name: 'claim_approval', label: 'Claim approval', type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'review', type: 'approval', label: 'Review', config },
    { id: 'done', type: 'end', label: 'Done' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'review' },
    { id: 'e2', source: 'review', target: 'done', label: 'approve' },
    { id: 'e3', source: 'review', target: 'done', label: 'reject' },
  ],
});
/** What a save of the draft is refused for. */
const refusals = (draft: unknown) => {
  const parsed = FlowSchema.safeParse(draft);
  return parsed.success ? [] : parsed.error.issues.map((i) => i.message);
};

/** The editor loop: every patch lands on the draft the inspector renders next. */
async function open(config: Config) {
  let current: Record<string, unknown> = flowWith(config);
  function Host() {
    const [draft, setDraft] = React.useState(current);
    return (
      <FlowNodeInspector
        type="flow" name="claim_approval" draft={draft}
        selection={{ kind: 'node', id: 'review' } as MetadataSelection}
        onPatch={(patch) => setDraft((d) => (current = { ...d, ...(patch as object) }))}
        onClearSelection={vi.fn()} readOnly={false} locale="en-US"
      />
    );
  }
  render(<Host />);
  // `Fallback approvers` is a field of the engine's answer alone.
  if (engineAnswers) await screen.findByText('Fallback Approvers', { selector: 'label' });
  return { draft: () => current, config: () => (current.nodes as Array<{ config: Config }>)[1]!.config };
}

/** The inputs of a list's cells labelled `label`, one for each row that draws the cell. */
const cells = (list: string, label: string) => {
  const box = screen.getByText(list, { selector: 'label' }).parentElement!;
  return within(box).queryAllByText(label, { selector: 'label' }).map((l) => l.parentElement!.querySelector('input')!);
};
const enter = (input: HTMLInputElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

describe.each([
  ['the columns the engine publishes', true],
  ['the offline columns', false],
])('a stored approver with `organization`, %s', (_from, answers) => {
  beforeEach(() => { engineAnswers = answers; });

  it.each([
    ['', {}],
    [', also with auto_approve', { onEmptyApprovers: 'auto_approve' }],
  ])('a stored row keeps its organization after an edit%s, and the save is refused until it is cleared', async (_also, extra) => {
    const studio = await open({ approvers: [STORED, PLAIN], ...extra });
    enter(cells('Approvers', 'Group')[0]!, 'treasury');
    expect(studio.config().approvers).toEqual([{ ...STORED, group: 'treasury' }, PLAIN]);
    expect(refusals(studio.draft())).toEqual([expect.stringContaining('Delete `organization` from this approver')]);

    enter(cells('Approvers', 'Organization')[0]!, '');
    expect(studio.config().approvers).toEqual([{ type: 'field', value: 'owner_id', group: 'treasury' }, PLAIN]);
    expect(refusals(studio.draft())).toEqual([]);
  });

  it('the value is shown on the approver that has it alone, and a new approver offers none', async () => {
    await open({ approvers: [STORED, PLAIN] });
    fireEvent.click(within(screen.getByText('Approvers', { selector: 'label' }).parentElement!).getByText(/^Add/));
    expect(cells('Approvers', 'Group')).toHaveLength(3);
    expect(cells('Approvers', 'Organization').map((i) => i.value)).toEqual(['$root']);
  });

  it('a list without the key draws no such cell', async () => {
    await open({ approvers: [PLAIN] });
    expect(cells('Approvers', 'Organization')).toEqual([]);
  });
});

it('a stored fallback approver keeps its organization after an edit, and shows it', async () => {
  const studio = await open({ approvers: [PLAIN], onEmptyApprovers: 'fallback', fallbackApprovers: [STORED] });
  enter(cells('Fallback Approvers', 'Group')[0]!, 'treasury');
  expect(studio.config().fallbackApprovers).toEqual([{ ...STORED, group: 'treasury' }]);
  expect(refusals(studio.draft())).toEqual([expect.stringContaining('fallbackApprovers[0].organization')]);
  enter(cells('Fallback Approvers', 'Organization')[0]!, '');
  expect(refusals(studio.draft())).toEqual([]);
});
