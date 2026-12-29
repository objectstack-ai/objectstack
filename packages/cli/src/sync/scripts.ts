// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D2] The scripts an item carries: a hook's or an action's own, and
 * those of the actions an object holds. Whoever pushes them makes code run on
 * the server, so the plan says which are new or changed and what each may do.
 */

import { sameValue, type StoredItem } from './documents.js';

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

interface Script {
  body: Record<string, unknown>;
  /** An action's script always does; a hook's where the hook asks for it. */
  asSystem: boolean;
}

/** Each script of an item, by what the plan calls it. */
function scriptsOf({ type, body }: Pick<StoredItem, 'type' | 'body'>): Map<string, Script> {
  const holders: Array<[string, unknown]> = type === 'hook' || type === 'action'
    ? [['its script', body]]
    : type === 'object' && Array.isArray(body.actions) ? body.actions.filter(isRecord).map((action) => [`the script of action '${String(action.name)}'`, action]) : [];
  return new Map(holders.flatMap(([called, holder]) => (
    isRecord(holder) && isRecord(holder.body) && holder.body.language === 'js' ? [[called, { body: holder.body, asSystem: type !== 'hook' || holder.runAs === 'system' }]] : [])));
}

/** ` (its script is new, may use api.read, runs as the system)`, or nothing when no script of the item changes. */
export function scriptNote(item: Pick<StoredItem, 'type' | 'body'>, stored: StoredItem | undefined): string {
  const before = stored ? scriptsOf(stored) : new Map<string, Script>();
  const notes = [...scriptsOf(item)].filter(([called, script]) => !sameValue(script, before.get(called))).map(([called, { body, asSystem }]) => {
    const uses = Array.isArray(body.capabilities) && body.capabilities.length > 0 ? body.capabilities.join(', ') : 'no capability';
    return `${called} ${before.has(called) ? 'changes' : 'is new'}, may use ${uses}${asSystem ? ', runs as the system' : ''}`;
  });
  return notes.length > 0 ? ` (${notes.join('; ')})` : '';
}
