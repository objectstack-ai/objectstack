// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { FlowSimulatorPanel } from './FlowSimulatorPanel';

afterEach(cleanup);

/**
 * ADR-0044: the Debug panel models an approval as a durable pause and offers its
 * out-edge labels (approve / reject / revise) as decision buttons, so an author
 * can walk a revise loop instead of fanning out to every branch.
 */
const reviseFlow = {
  nodes: [
    { id: 's', type: 'start' },
    { id: 'a', type: 'approval', label: 'Review' },
    { id: 'w', type: 'wait', label: 'Awaiting Revision' },
    { id: 'ok', type: 'end', label: 'Approved' },
    { id: 'no', type: 'end', label: 'Rejected' },
  ],
  edges: [
    { source: 's', target: 'a' },
    { source: 'a', target: 'ok', label: 'approve' },
    { source: 'a', target: 'no', label: 'reject' },
    { source: 'a', target: 'w', label: 'revise' },
    { source: 'w', target: 'a', label: 'resubmit', type: 'back' },
  ],
};

describe('FlowSimulatorPanel — approval decisions', () => {
  it('offers approve / reject / revise buttons when the run pauses at an approval', () => {
    render(<FlowSimulatorPanel nodes={reviseFlow.nodes} edges={reviseFlow.edges} variables={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    expect(screen.getByRole('button', { name: /approve/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reject/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /revise/i })).toBeInTheDocument();
  });

  it('walks the full revise loop through the UI: revise → continue → approve → done', () => {
    render(<FlowSimulatorPanel nodes={reviseFlow.nodes} edges={reviseFlow.edges} variables={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    // Round 1: send back for revision.
    fireEvent.click(screen.getByRole('button', { name: /revise/i }));
    // Paused at the wait node → a plain Continue resumes over the back-edge.
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    // Round 2: the approval suspends again → decide approve.
    fireEvent.click(screen.getByRole('button', { name: /approve/i }));
    expect(screen.getByText('done')).toBeInTheDocument();
  });
});

/**
 * objectui#10692: successor selection lists every out-edge it considered, and an
 * unguarded one (no condition, not the default) has no condition text to show.
 * The timeline names it by its target instead of drawing an empty row.
 */
describe('FlowSimulatorPanel — successor diagnostics (objectui#10692)', () => {
  const gatewayFlow = {
    nodes: [
      { id: 's', type: 'start' },
      { id: 'd', type: 'decision', label: 'Route' },
      { id: 'hi', type: 'end', label: 'High' },
      { id: 'lo', type: 'end', label: 'Low' },
    ],
    edges: [
      { source: 's', target: 'd' },
      { id: 'g', source: 'd', target: 'hi', condition: '1 > 5' },
      { id: 'u', source: 'd', target: 'lo' },
    ],
  };

  it('names an unguarded out-edge by its target beside the guarded one', () => {
    render(<FlowSimulatorPanel nodes={gatewayFlow.nodes} edges={gatewayFlow.edges} variables={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
    expect(screen.getByText('1 > 5')).toBeInTheDocument();
    // By its target's name, the rule the canvas reads (objectui#13242).
    expect(screen.getByText('→ Low')).toBeInTheDocument();
    expect(screen.queryByText('→ lo')).toBeNull();
  });
});

/**
 * objectstack#43579: a run the start condition stops reads "would not start",
 * and going on past it is the author's explicit click, for that run only.
 */
describe('FlowSimulatorPanel — start condition', () => {
  const nodes = [
    { id: 's', type: 'start', config: { condition: 'amount > 200' } },
    { id: 'u', type: 'update_record', label: 'Mark for review' },
    { id: 'e', type: 'end' },
  ];
  const edges = [{ source: 's', target: 'u' }, { source: 'u', target: 'e' }];
  const run = () => fireEvent.click(screen.getByRole('button', { name: /^run$/i }));
  const steps = () => screen.getAllByRole('listitem').filter((li) => li.closest('ol')).length;

  it('stops at the start, offers Run anyway, and checks again on the next Run', () => {
    render(
      <FlowSimulatorPanel nodes={nodes} edges={edges} variables={[{ name: 'amount', isInput: true, defaultValue: 50 }]} />,
    );
    expect(screen.queryByRole('button', { name: 'Run anyway' })).toBeNull();
    run();
    expect(screen.getByText('would not start')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^step$/i })).toBeDisabled();
    expect(steps()).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Run anyway' }));
    expect(screen.getByText('done')).toBeInTheDocument();
    expect(steps()).toBe(3);
    expect(screen.queryByRole('button', { name: 'Run anyway' })).toBeNull();

    run();
    expect(screen.getByText('would not start')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('50'), { target: { value: '500' } });
    run();
    expect(screen.getByText('done')).toBeInTheDocument();
    expect(steps()).toBe(3);
  });
});
