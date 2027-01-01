// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] The scripts an item carries: a hook's or an action's own, and
 * those of the actions an object holds and of the script steps of a flow.
 * Whoever pushes them makes code run on the server, so the plan says which are
 * new or changed and what each may do.
 * It says the same of a `react` page's code, which runs in the browser of each
 * person who opens the page, and of a flow that runs as the system. And it says
 * when a form opens its address to people who are not signed in, as Studio
 * does before it publishes one, and when that address closes.
 */

import { anonymousFormIntakeSlug } from '@objectstack/spec/ui';
import { sameValue, type StoredItem } from './documents.js';
import { scriptSteps } from './flow-steps.js';

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

interface Script {
  body: Record<string, unknown>;
  /** An action's script always does; a hook's where the hook asks for it. A formula and a flow's step read and write nothing. */
  asSystem: boolean;
  /** `leave_request (beforeInsert)`: what makes a hook run. Nothing for an action, which a person starts. */
  at?: string;
}

const list = (v: unknown): string => (Array.isArray(v) ? v : [v]).map(String).sort().join(', ');

/** Each script and formula of an item, by what the plan calls it. */
function scriptsOf({ type, body }: Pick<StoredItem, 'type' | 'body'>): Map<string, Script> {
  const holders: Array<[string, string, unknown]> = type === 'hook' || type === 'action'
    ? [['its', '', body]]
    : type === 'flow' ? scriptSteps(body).map(({ id, config }) => ['the', ` of step '${id}'`, config])
      : type === 'object' && Array.isArray(body.actions) ? body.actions.filter(isRecord).map((action) => ['the', ` of action '${String(action.name)}'`, action]) : [];
  return new Map(holders.flatMap(([whose, of, holder]): Array<[string, Script]> => {
    if (!isRecord(holder) || !isRecord(holder.body)) return [];
    const at = type === 'hook' ? { at: `${list(holder.object)} (${list(holder.events)})` } : {};
    if (holder.body.language === 'js') return [[`${whose} script${of}`, { body: holder.body, asSystem: type === 'hook' ? holder.runAs === 'system' : type !== 'flow', ...at }]];
    return holder.body.language === 'expression' ? [[`${whose} formula${of}`, { body: holder.body, asSystem: false, ...at }]] : [];
  }));
}

/**
 * ` (its script is new, may use api.read, runs as the system)`, or nothing when
 * no script or formula of the item changes. A script that runs as the system is
 * named too when it runs on another object or at another event than before.
 */
export function scriptNote(item: Pick<StoredItem, 'type' | 'body'>, stored: StoredItem | undefined, open: ReadonlySet<string>): string {
  if (item.type === 'page') {
    const [code, was] = [item.body, stored?.body].map((page) => (page?.kind === 'react' ? page.source : undefined));
    return code === undefined || code === was ? '' : ` (its code ${was === undefined ? 'is new' : 'changes'}, runs in the browser of everyone who opens the page)`;
  }
  if (item.type === 'form') return addressNote(item.body, stored?.body, open);
  const before = stored ? scriptsOf(stored) : new Map<string, Script>();
  const notes = [...scriptsOf(item)].flatMap(([called, { body, asSystem, at }]) => {
    const was = before.get(called);
    const moved = asSystem && was && was.at !== at ? [`now on ${at} instead of ${was.at}`] : [];
    if (was && was.asSystem === asSystem && sameValue(body, was.body)) return moved.map((where) => `${called} runs as the system, ${where}`);
    const uses = Array.isArray(body.capabilities) && body.capabilities.length > 0 ? body.capabilities.join(', ') : 'no capability';
    return [[`${called} ${was ? 'changes' : 'is new'}`, ...(body.language === 'js' ? [`may use ${uses}`] : []), ...(asSystem ? ['runs as the system'] : []), ...moved].join(', ')];
  });
  if (item.type === 'flow' && item.body.runAs === 'system') notes.unshift('it runs as the system');
  return notes.length > 0 ? ` (${notes.join('; ')})` : '';
}

const addressOf = (form: Record<string, unknown> | undefined): string | null => anonymousFormIntakeSlug(form?.sharing);

/** The public addresses of the forms among some items. */
export const openAddresses = (items: ReadonlyArray<Pick<StoredItem, 'type' | 'body'>>): Set<string> => new Set(items.flatMap(({ type, body }) => (type === 'form' && addressOf(body)) || []));

/** What becomes of a form's public address when the form changes, or is deleted. `open` are the addresses of all forms after the push. */
export function addressNote(form: Record<string, unknown> | undefined, stored: Record<string, unknown> | undefined, open: ReadonlySet<string>): string {
  const [now, was] = [addressOf(form), addressOf(stored)];
  const notes = now === was ? [] : [
    ...(now === null ? [] : [`anyone who has the address /forms/${now} can submit it, without signing in`]),
    ...(was === null || open.has(was) ? [] : [`/forms/${was} takes no more submissions`]),
  ];
  return notes.length > 0 ? ` (${notes.join('; ')})` : '';
}

/** Whether an item carries a script or a formula. An object's are those of its actions, a flow's those of its steps. */
export const hasScript = (item: Pick<StoredItem, 'type' | 'body'>): boolean => scriptsOf(item).size > 0;
