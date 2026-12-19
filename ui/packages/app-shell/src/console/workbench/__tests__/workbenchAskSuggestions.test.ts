// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench ask-AI box's suggested questions (objectstack#39878): which
 * chips the person's state offers, in what order, and when none are offered.
 * `t` echoes the key, so an assertion fails if a chip's copy is hardcoded.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  MAX_WORKBENCH_ASK_SUGGESTIONS,
  appDeclaredAskQuestions,
  appsDeclareAskCopy,
  overdueTaskCount,
  workbenchAskSuggestions,
  type WorkbenchAskState,
} from '../workbenchAskSuggestions';
import type { WorkbenchTasksReading } from '../WorkbenchTaskColumn';
import { AiChatNavParamsSchema } from '@objectstack/spec/ui';

// The schema the console reads through `useSpecUiRenderSchemasWhen` (#40029).
const copySchemas = { AiChatNavParamsSchema };

const t = (key: string) => `«${key}»`;

const quiet: WorkbenchAskState = {
  hasProductApp: true,
  overdueTaskCount: 0,
  pendingApprovalCount: 0,
  appQuestions: [],
  mayBuild: false,
};

const kinds = (state: Partial<WorkbenchAskState>) =>
  workbenchAskSuggestions({ ...quiet, ...state }, t).map((chip) => chip.kind);

/** An app whose menu carries an `ai:chat` entry declaring these questions. */
function appAsking(name: string, suggestions: unknown) {
  return {
    name,
    navigation: [
      { id: 'nav_home', type: 'object', objectName: 'deal', label: 'Deals' },
      {
        id: 'nav_more',
        type: 'group',
        label: 'More',
        children: [{ id: 'nav_ask', type: 'component', label: 'Ask', componentRef: 'ai:chat', params: { suggestions } }],
      },
    ],
  };
}

describe('workbenchAskSuggestions', () => {
  it('an overdue task offers the overdue chip; a pending approval offers the approvals chip', () => {
    expect(workbenchAskSuggestions({ ...quiet, overdueTaskCount: 1 }, t)).toEqual([
      { kind: 'overdue_tasks', text: '«workbench.ask.suggestions.overdueTasks»' },
    ]);
    expect(workbenchAskSuggestions({ ...quiet, pendingApprovalCount: 3 }, t)).toEqual([
      { kind: 'pending_approvals', text: '«workbench.ask.suggestions.pendingApprovals»' },
    ]);
  });

  it('the chips follow the data: nothing overdue and nothing waiting offers neither', () => {
    expect(kinds({})).toEqual([]);
  });

  it('offers no chip at all on an environment with no product app', () => {
    expect(
      kinds({ hasProductApp: false, overdueTaskCount: 2, pendingApprovalCount: 2, appQuestions: ['Q'], mayBuild: true }),
    ).toEqual([]);
  });

  it('orders overdue, approvals, the apps\' questions, then the building suggestion, at most four', () => {
    const chips = workbenchAskSuggestions(
      { ...quiet, overdueTaskCount: 1, pendingApprovalCount: 1, appQuestions: ['A', 'B', 'C'], mayBuild: true },
      t,
    );
    expect(chips.map((chip) => chip.kind)).toEqual(['overdue_tasks', 'pending_approvals', 'app', 'build']);
    expect(chips).toHaveLength(MAX_WORKBENCH_ASK_SUGGESTIONS);
    expect(chips[2].text).toBe('A');
    expect(chips[3].text).toBe('«workbench.ask.suggestions.addField»');
  });

  it('the building suggestion keeps its place however many questions the apps declare', () => {
    expect(kinds({ appQuestions: ['A', 'B', 'C', 'D', 'E'], mayBuild: true })).toEqual(['app', 'app', 'app', 'build']);
    expect(kinds({ appQuestions: ['A', 'B', 'C', 'D', 'E'] })).toEqual(['app', 'app', 'app', 'app']);
  });

  it('only an administrator who may build is offered the building suggestion', () => {
    expect(kinds({ mayBuild: false, overdueTaskCount: 1 })).toEqual(['overdue_tasks']);
    expect(kinds({ mayBuild: true, overdueTaskCount: 1 })).toEqual(['overdue_tasks', 'build']);
  });

  it('a declared question offered already, or blank, is offered once or not at all', () => {
    const chips = workbenchAskSuggestions({ ...quiet, appQuestions: [' A ', 'A', '  ', 'B'] }, t);
    expect(chips.map((chip) => chip.text)).toEqual(['A', 'B']);
  });
});

describe('appDeclaredAskQuestions', () => {
  it('reads each app\'s `ai:chat` entry\'s suggestions, nested in a group, in the apps\' order', () => {
    expect(
      appDeclaredAskQuestions([appAsking('crm', ['Deals closing this month?']), { name: 'hr' }, appAsking('ops', ['Open incidents?'])], copySchemas),
    ).toEqual(['Deals closing this month?', 'Open incidents?']);
  });

  it('needs the schema only when an app\'s entry declares params (#40029)', () => {
    expect(appsDeclareAskCopy([{ name: 'hr' }, appAsking('crm', ['Deals closing this month?'])])).toBe(true);
    expect(appsDeclareAskCopy([{ name: 'hr' }])).toBe(false);
    expect(appDeclaredAskQuestions([{ name: 'hr' }], undefined)).toEqual([]);
  });

  it('an entry whose params the spec refuses declares none, and says so once per app record', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refused = appAsking('crm', 'not a list');
    expect(appDeclaredAskQuestions([refused], copySchemas)).toEqual([]);
    expect(appDeclaredAskQuestions([refused], copySchemas)).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('overdueTaskCount', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const reading = (over: Partial<WorkbenchTasksReading>): WorkbenchTasksReading => ({
    rows: [
      { id: 't1', title: 'Late', dueAt: '2026-12-05T09:00:00Z' },
      { id: 't2', title: 'Soon', dueAt: '2026-12-07T09:00:00Z' },
      { id: 't3', title: 'Undated' },
    ],
    total: 3,
    status: 'ready',
    readable: true,
    creatable: true,
    ...over,
  });

  it('counts the tasks whose due time has passed', () => {
    expect(overdueTaskCount(reading({}), now)).toBe(1);
  });

  it('claims nothing before the read answers, after it fails, or for a caller who may not read tasks', () => {
    expect(overdueTaskCount(reading({ status: 'loading' }), now)).toBe(0);
    expect(overdueTaskCount(reading({ status: 'error' }), now)).toBe(0);
    expect(overdueTaskCount(reading({ readable: false }), now)).toBe(0);
  });
});
