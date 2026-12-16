// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The suggested questions under the workbench's ask-AI box
 * (objectstack#39878): which chips it offers, and in what order. Kept free of
 * React so the rules are unit-tested without the box.
 *
 * The sources are the platform's own, plus what an app already declares
 * (the card's revision of 2026-12-06):
 *
 * - an open task assigned to the person (`sys_task`) whose due time has
 *   passed: "Which of my tasks are overdue?";
 * - an approval waiting on the person: "What is waiting for my approval?";
 * - the questions an installed app declares for its AI inquiry page — the
 *   `suggestions` of its `ai:chat` navigation entry (`AiChatNavParamsSchema`),
 *   read the way that page reads them (`readAiChatPageCopy`);
 * - for an administrator who may build, one building suggestion, last.
 *
 * So "the chips change with the data" means those two counts: an overdue task
 * makes its chip appear, the task done takes it away. Suggestions about an
 * app's own work items wait for the platform to know what a work item is.
 *
 * None at all on an environment with no product app: there is nothing to ask
 * about yet, and the start wizard there offers to build one.
 *
 * @module
 */

import {
  aiChatEntryDeclaresCopy,
  findAiChatNavEntry,
  readAiChatPageCopy,
  type AiChatPageCopySchemas,
} from '../ai/appAskPageModel.js';
import { isWorkbenchTaskOverdue, type WorkbenchTasksReading } from './WorkbenchTaskColumn.js';

/** The most chips the box offers. */
export const MAX_WORKBENCH_ASK_SUGGESTIONS = 4;

/**
 * Where a chip comes from. A `build` chip opens the build agent; every other
 * chip is a question for the `ask` agent.
 */
export type WorkbenchAskSuggestionKind = 'overdue_tasks' | 'pending_approvals' | 'app' | 'build';

export interface WorkbenchAskSuggestion {
  kind: WorkbenchAskSuggestionKind;
  /** The chip's text, sent as the question when it is picked. */
  text: string;
}

/** What the chips are chosen from: the person's state, read by the box's host. */
export interface WorkbenchAskState {
  /** Whether the environment has a product app the person may open. */
  hasProductApp: boolean;
  /** Open tasks assigned to the person whose due time has passed. */
  overdueTaskCount: number;
  /** Approvals waiting on the person; 0 until the read has answered. */
  pendingApprovalCount: number;
  /** The questions the person's product apps declare, in the launcher's order. */
  appQuestions: readonly string[];
  /** An administrator who may build, where the runtime serves the build agent. */
  mayBuild: boolean;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The chips, in order: the person's overdue tasks, their pending approvals,
 * the apps' declared questions, then the building suggestion — at most
 * {@link MAX_WORKBENCH_ASK_SUGGESTIONS}. The building suggestion keeps its
 * place however many questions the apps declare; a declared question that
 * repeats one already offered is offered once.
 */
export function workbenchAskSuggestions(state: WorkbenchAskState, t: Translate): WorkbenchAskSuggestion[] {
  if (!state.hasProductApp) return [];
  const chips: WorkbenchAskSuggestion[] = [];
  if (state.overdueTaskCount > 0) {
    chips.push({
      kind: 'overdue_tasks',
      text: t('workbench.ask.suggestions.overdueTasks', { defaultValue: 'Which of my tasks are overdue?' }),
    });
  }
  if (state.pendingApprovalCount > 0) {
    chips.push({
      kind: 'pending_approvals',
      text: t('workbench.ask.suggestions.pendingApprovals', { defaultValue: 'What is waiting for my approval?' }),
    });
  }
  const build: WorkbenchAskSuggestion[] = state.mayBuild
    ? [{ kind: 'build', text: t('workbench.ask.suggestions.addField', { defaultValue: 'Help me add a field to an app' }) }]
    : [];
  const room = MAX_WORKBENCH_ASK_SUGGESTIONS - build.length;
  const offered = new Set(chips.map((chip) => chip.text));
  for (const question of state.appQuestions) {
    if (chips.length >= room) break;
    const text = question.trim();
    if (!text || offered.has(text)) continue;
    offered.add(text);
    chips.push({ kind: 'app', text });
  }
  return [...chips.slice(0, room), ...build];
}

/**
 * The questions the given apps declare: each app's `ai:chat` navigation
 * entry's `suggestions`, in the apps' order, each app's in its declared order.
 * An app with no such entry, or one whose `params` the spec refuses, declares
 * none (`readAiChatPageCopy`).
 */
export function appDeclaredAskQuestions(
  apps: readonly unknown[],
  schemas: AiChatPageCopySchemas | undefined,
): string[] {
  return apps.flatMap((app) => declaredQuestionsOf(app, schemas));
}

/**
 * Does any of the given apps' `ai:chat` entries declare `params`, so that
 * {@link appDeclaredAskQuestions} needs the schema? A render reads the schema
 * through `useSpecUiRenderSchemasWhen` with this answer, so a workbench whose
 * apps declare no copy never waits for it (#40029).
 */
export function appsDeclareAskCopy(apps: readonly unknown[]): boolean {
  return apps.some((app) => aiChatEntryDeclaresCopy(findAiChatNavEntry(app)));
}

/**
 * Each app record's reading, kept while the record lives: the metadata
 * provider hands the same record to every render, so a record the spec
 * refuses is judged, and said so on the console, once rather than per render.
 */
const declaredByApp = new WeakMap<object, readonly string[]>();

function declaredQuestionsOf(app: unknown, schemas: AiChatPageCopySchemas | undefined): readonly string[] {
  if (!app || typeof app !== 'object') return [];
  const held = declaredByApp.get(app);
  if (held) return held;
  const questions = readAiChatPageCopy(findAiChatNavEntry(app), schemas).suggestions;
  declaredByApp.set(app, questions);
  return questions;
}

/**
 * How many of the person's open tasks are overdue, by the task column's own
 * reading (`useWorkbenchTasks`). 0 until that read has answered, and for a
 * caller who may not read `sys_task`: no chip claims what was never read.
 */
export function overdueTaskCount(tasks: WorkbenchTasksReading, now: number = Date.now()): number {
  if (!tasks.readable || tasks.status !== 'ready') return 0;
  return tasks.rows.filter((row) => isWorkbenchTaskOverdue(row, now)).length;
}
