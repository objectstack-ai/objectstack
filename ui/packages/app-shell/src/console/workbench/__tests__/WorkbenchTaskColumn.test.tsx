// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's 「My tasks」 column (`WorkbenchTaskColumn`): the open
 * `sys_task` rows assigned to the signed-in person, read with the
 * `assigned_to_me` view's filter, dated ones first and an overdue time in red;
 * the pill is the read's total; a row opens the task record and 「View all」
 * the `assigned_to_me` list. "Nothing assigned" only once the read answered;
 * a failed read says so; a caller who may not read `sys_task` is asked nothing.
 * A caller who may create `sys_task` gets the quick-add row, and an empty list
 * invites them to use it (`workbench.tasks.emptyInvite`).
 *
 * `t` echoes the KEY, so an assertion on «workbench.tasks.empty» fails if the
 * copy is ever hardcoded.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act, render, screen, cleanup, within, waitFor, fireEvent } from '@testing-library/react';
import { notifyDataChanged, useDataInvalidation } from '@object-ui/react';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => `«${key}»`, language: 'en' }),
  useDisplayLocale: () => 'en',
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Zhang San' } }),
}));

const grant = { loaded: true, read: true, create: true };
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({
    isLoaded: grant.loaded,
    can: (object: string, op: string) =>
      object === 'sys_task' && ((op === 'read' && grant.read) || (op === 'create' && grant.create)),
  }),
}));

// One adapter instance for the whole run, as the console's provider hands out.
const find = vi.fn();
const create = vi.fn();
const adapter = { find, create };
vi.mock('../../../providers/AdapterProvider', () => ({ useAdapter: () => adapter }));

// The record form's pickers stand in as plain inputs: the quick-add's job is
// what it sends, not how the person and date pickers draw.
vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getLazyFieldWidget: () => ({ id, value, onChange }: any) => (
    <input data-testid={`picker-${id}`} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import {
  WorkbenchTaskColumn,
  orderWorkbenchTasks,
  isWorkbenchTaskOverdue,
} from '../WorkbenchTaskColumn';
import { __resetHeldAnswers } from '../../../hooks/useHeldAnswer';
// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

beforeEach(() => {
  __resetHeldAnswers();
  grant.loaded = true;
  grant.read = true;
  grant.create = true;
  navigate.mockReset();
  find.mockReset();
  create.mockReset();
});

afterEach(() => cleanup());

describe('orderWorkbenchTasks', () => {
  it('puts dated tasks first, soonest first, and keeps undated ones in read order after them', () => {
    const ordered = orderWorkbenchTasks([
      { id: 'none-a', title: 'A' },
      { id: 'later', title: 'B', dueAt: iso(3 * DAY) },
      { id: 'none-b', title: 'C' },
      { id: 'overdue', title: 'D', dueAt: iso(-2 * DAY) },
      { id: 'bad', title: 'E', dueAt: 'not a date' },
    ]);
    expect(ordered.map((r) => r.id)).toEqual(['overdue', 'later', 'none-a', 'none-b', 'bad']);
  });

  it('calls a task overdue only when it has a due time that has passed', () => {
    const now = Date.now();
    expect(isWorkbenchTaskOverdue({ id: '1', title: '', dueAt: iso(-DAY) }, now)).toBe(true);
    expect(isWorkbenchTaskOverdue({ id: '2', title: '', dueAt: iso(DAY) }, now)).toBe(false);
    expect(isWorkbenchTaskOverdue({ id: '3', title: '' }, now)).toBe(false);
  });
});

describe('WorkbenchTaskColumn', () => {
  it('reads the open tasks assigned to the person with the assigned_to_me filter', async () => {
    find.mockResolvedValue({ data: [], total: 0 });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    const [object, params] = find.mock.calls[0];
    expect(object).toBe('sys_task');
    expect(params.$filter).toEqual([
      { field: 'assignee_id', operator: 'equals', value: 'u1' },
      { field: 'status', operator: 'not_equals', value: 'done' },
    ]);
    expect(params.$orderby).toEqual({ due_at: 'asc' });
  });

  it('lists three rows, dated first, with the total in the pill and an overdue time in red', async () => {
    find.mockResolvedValue({
      data: [
        { id: 't-none', title: 'Write notes', due_at: null },
        { id: 't-soon', title: 'Send quote', due_at: iso(2 * DAY) },
        { id: 't-late', title: 'Call back', due_at: iso(-DAY) },
        { id: 't-later', title: 'Plan offsite', due_at: iso(9 * DAY) },
      ],
      total: 7,
    });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    const rows = await screen.findAllByTestId('workbench-task-row');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Call back'),
      expect.stringContaining('Send quote'),
      expect.stringContaining('Plan offsite'),
    ]);
    expect(screen.getByTestId('workbench-tasks-count')).toHaveTextContent('7');

    expect(rows[0]).toHaveAttribute('data-overdue', 'true');
    const lateDue = within(rows[0]).getByTestId('workbench-task-due');
    expect(lateDue).toHaveTextContent('«workbench.tasks.overdue»');
    expect(lateDue).toHaveClass('text-destructive');

    expect(rows[1]).not.toHaveAttribute('data-overdue');
    expect(within(rows[1]).getByTestId('workbench-task-due')).not.toHaveClass('text-destructive');
    // Rows on show: no notice line.
    expect(screen.queryByTestId('workbench-tasks-notice')).not.toBeInTheDocument();
  });

  it('opens the task record from a row and the assigned_to_me list from 「View all」, in this app', async () => {
    find.mockResolvedValue({ data: [{ id: 'task 1', title: 'Send quote', due_at: iso(DAY) }], total: 1 });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    (await screen.findByTestId('workbench-task-row')).click();
    expect(navigate).toHaveBeenLastCalledWith('/apps/workbench/sys_task/record/task%201');
    screen.getByTestId('workbench-tasks-view-all').click();
    expect(navigate).toHaveBeenLastCalledWith('/apps/workbench/sys_task/view/assigned_to_me');
  });

  it('says it is loading until the read answers, then that nothing is assigned', async () => {
    let answer: (v: unknown) => void = () => {};
    find.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    const notice = await screen.findByTestId('workbench-tasks-notice');
    expect(notice).toHaveAttribute('data-status', 'loading');
    expect(notice).not.toHaveTextContent('«workbench.tasks.empty');

    await act(async () => answer({ data: [], total: 0 }));
    expect(screen.getByTestId('workbench-tasks-notice')).toHaveAttribute('data-status', 'ready');
    expect(screen.getByTestId('workbench-tasks-notice')).toHaveTextContent('«workbench.tasks.emptyInvite»');
    expect(screen.queryByTestId('workbench-tasks-count')).not.toBeInTheDocument();
  });

  it('says a failed read failed, never that nothing is assigned', async () => {
    find.mockRejectedValue(Object.assign(new Error('denied'), { status: 403 }));
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    await waitFor(() =>
      expect(screen.getByTestId('workbench-tasks-notice')).toHaveAttribute('data-status', 'error'),
    );
    expect(screen.getByTestId('workbench-tasks-notice')).not.toHaveTextContent('«workbench.tasks.empty');
  });

  it('asks nothing for a caller who may not read sys_task, and keeps the line that opens the list', () => {
    grant.read = false;
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    expect(find).not.toHaveBeenCalled();
    expect(screen.queryByTestId('workbench-tasks-count')).not.toBeInTheDocument();
    screen.getByTestId('workbench-tasks-open').click();
    expect(navigate).toHaveBeenCalledWith('/apps/workbench/sys_task/view/assigned_to_me');
  });

  it('re-reads in place when a task changes, and drops a completed one', async () => {
    find.mockResolvedValueOnce({ data: [{ id: 't1', title: 'Send quote', due_at: iso(DAY) }], total: 1 });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    expect(await screen.findByTestId('workbench-task-row')).toHaveTextContent('Send quote');

    find.mockResolvedValueOnce({ data: [], total: 0 });
    act(() => notifyDataChanged({ objectName: 'sys_task', recordId: 't1' }));
    await waitFor(() => expect(screen.getByTestId('workbench-tasks-notice')).toHaveTextContent('«workbench.tasks.emptyInvite»'));
    expect(find).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('workbench-task-row')).not.toBeInTheDocument();
  });
});

describe('WorkbenchTaskColumn quick-add', () => {
  const typeTitle = (value: string) =>
    fireEvent.change(screen.getByTestId('workbench-task-quick-add-title'), { target: { value } });

  it('invites a first task on an empty list, and opens the form from the add row', async () => {
    find.mockResolvedValue({ data: [], total: 0 });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    await waitFor(() =>
      expect(screen.getByTestId('workbench-tasks-notice')).toHaveTextContent('«workbench.tasks.emptyInvite»'),
    );
    expect(screen.queryByTestId('workbench-task-quick-add')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workbench-task-quick-add-open'));
    expect(screen.getByTestId('workbench-task-quick-add-title')).toHaveFocus();
    // The assignee starts as the signed-in person.
    expect(screen.getByTestId('picker-workbench_task_assignee_id')).toHaveValue('u1');
    expect(screen.getByTestId('workbench-task-quick-add-submit')).toBeDisabled();
  });

  it('creates a sys_task assigned to me, announces the change, and the column re-reads to list it', async () => {
    find.mockResolvedValueOnce({ data: [], total: 0 });
    create.mockResolvedValue({ id: 't9', title: 'Send quote' });
    const seen: string[] = [];
    function Spy() {
      const n = useDataInvalidation('sys_task');
      seen.push(String(n));
      return null;
    }
    render(
      <>
        <WorkbenchTaskColumn appSegment="workbench" />
        <Spy />
      </>,
    );
    await waitFor(() => expect(find).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('workbench-task-quick-add-open'));
    typeTitle('  Send quote  ');
    const due = iso(DAY);
    fireEvent.change(screen.getByTestId('picker-workbench_task_due_at'), { target: { value: due } });

    find.mockResolvedValueOnce({ data: [{ id: 't9', title: 'Send quote', due_at: due }], total: 1 });
    fireEvent.click(screen.getByTestId('workbench-task-quick-add-submit'));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith('sys_task', { title: 'Send quote', assignee_id: 'u1', due_at: due });
    expect(await screen.findByTestId('workbench-task-row')).toHaveTextContent('Send quote');
    expect(find).toHaveBeenCalledTimes(2);
    expect(new Set(seen).size).toBeGreaterThan(1);
    expect(screen.getByTestId('workbench-task-quick-add-added')).toHaveTextContent('«workbench.tasks.quickAdd.added»');
    // Cleared for the next one, the assignee kept.
    expect(screen.getByTestId('workbench-task-quick-add-title')).toHaveValue('');
    expect(screen.getByTestId('picker-workbench_task_assignee_id')).toHaveValue('u1');
  });

  it('sends no due time when none was picked, and says where a task given to someone else went', async () => {
    find.mockResolvedValue({ data: [], total: 0 });
    create.mockResolvedValue({ id: 't10' });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    fireEvent.click(await screen.findByTestId('workbench-task-quick-add-open'));
    typeTitle('Review contract');
    fireEvent.change(screen.getByTestId('picker-workbench_task_assignee_id'), { target: { value: 'u2' } });
    fireEvent.submit(screen.getByTestId('workbench-task-quick-add'));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith('sys_task', { title: 'Review contract', assignee_id: 'u2' });
    expect(await screen.findByTestId('workbench-task-quick-add-added')).toHaveTextContent(
      '«workbench.tasks.quickAdd.addedElsewhere»',
    );
  });

  it('keeps what was typed and shows the server words when the create is refused', async () => {
    find.mockResolvedValue({ data: [], total: 0 });
    create.mockRejectedValue(Object.assign(new Error('Title is too long'), { status: 400 }));
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    fireEvent.click(await screen.findByTestId('workbench-task-quick-add-open'));
    typeTitle('Call back');
    fireEvent.click(screen.getByTestId('workbench-task-quick-add-submit'));
    expect(await screen.findByTestId('workbench-task-quick-add-error')).toHaveTextContent('Title is too long');
    expect(screen.getByTestId('workbench-task-quick-add-title')).toHaveValue('Call back');
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('closes on Cancel and drops what was typed', async () => {
    find.mockResolvedValue({ data: [], total: 0 });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    fireEvent.click(await screen.findByTestId('workbench-task-quick-add-open'));
    typeTitle('Draft');
    fireEvent.click(screen.getByTestId('workbench-task-quick-add-cancel'));
    expect(screen.queryByTestId('workbench-task-quick-add')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('workbench-task-quick-add-open'));
    expect(screen.getByTestId('workbench-task-quick-add-title')).toHaveValue('');
  });

  it('offers no quick-add to a caller who may not create sys_task, and keeps the plain empty line', async () => {
    grant.create = false;
    find.mockResolvedValue({ data: [], total: 0 });
    render(<WorkbenchTaskColumn appSegment="workbench" />);
    await waitFor(() =>
      expect(screen.getByTestId('workbench-tasks-notice')).toHaveTextContent('«workbench.tasks.empty»'),
    );
    expect(screen.queryByTestId('workbench-task-quick-add-open')).not.toBeInTheDocument();
  });
});
