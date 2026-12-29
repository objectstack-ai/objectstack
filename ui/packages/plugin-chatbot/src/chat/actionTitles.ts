/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What an app action is CALLED in the chat and in the AI Approvals inbox: the
 * action's own label, in the reader's language (objectstack#46794). Both read
 * it here, so one action carries one name on both.
 *
 * The label has the two sources an action button has, in the same order: the
 * app's translation bundle, then the label the server serves on the object's
 * definition. Where neither names the action there is no label, and the caller
 * keeps the title it had.
 */
import * as React from 'react';
import {
  ACTION_TOOL_OBJECT_SEPARATOR,
  ACTION_TOOL_PREFIX,
  AI_TOOL_NAME_MAX_LENGTH,
  actionToolName,
} from '@objectstack/spec/ai';
import { useObjectTranslation, useSafeFieldLabel } from '@object-ui/i18n';
import { useAdapter } from '@object-ui/react';
import { humanizeToolName, type ToolTitleTranslator } from '../tool-display';

/** An action by its two names; `objectName` is empty for an action on no object. */
export interface ActionRef {
  objectName: string;
  actionName: string;
}

/** The actions an object's served definition declares, by name, with their labels. */
type ServedActions = ReadonlyMap<string, string | undefined>;

/**
 * What a tool name says about its action, by the spec's naming rule
 * ({@link actionToolName}): the action itself, or, where the name can be split
 * in more than one way or was shortened, only the objects it can be on. Such a
 * name is never split by guess: the objects' own definitions decide it
 * ({@link declaredActionOf}). `undefined` for a tool that is no action.
 */
export function readActionToolName(
  toolName: string,
): { action: ActionRef } | { objects: string[] } | undefined {
  if (!toolName.startsWith(ACTION_TOOL_PREFIX)) return undefined;
  const rest = toolName.slice(ACTION_TOOL_PREFIX.length);
  if (!rest) return undefined;
  const splits: ActionRef[] = [];
  for (let i = 1; i < rest.length; i += 1) {
    if (!rest.startsWith(ACTION_TOOL_OBJECT_SEPARATOR, i)) continue;
    const actionName = rest.slice(i + ACTION_TOOL_OBJECT_SEPARATOR.length);
    if (actionName) splits.push({ objectName: rest.slice(0, i), actionName });
  }
  // A name of the greatest length may be a shortened one, whose end is a hash.
  if (splits.length > 1 || toolName.length >= AI_TOOL_NAME_MAX_LENGTH) {
    return { objects: splits.map((split) => split.objectName) };
  }
  return { action: splits[0] ?? { objectName: '', actionName: rest } };
}

/**
 * The one declared action whose tool carries this name, or `undefined` when
 * the definitions read so far declare none, or more than one.
 */
function declaredActionOf(
  toolName: string,
  objects: readonly string[],
  served: ReadonlyMap<string, ServedActions>,
): ActionRef | undefined {
  const matches: ActionRef[] = [];
  for (const objectName of objects) {
    for (const actionName of served.get(objectName)?.keys() ?? []) {
      if (actionToolName({ name: actionName, objectName }) === toolName) matches.push({ objectName, actionName });
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

/** The actions a served object definition declares. */
function servedActionsOf(schema: unknown): ServedActions {
  const actions = (schema as { actions?: unknown } | null | undefined)?.actions;
  const byName = new Map<string, string | undefined>();
  if (!Array.isArray(actions)) return byName;
  for (const action of actions as Array<{ name?: unknown; label?: unknown } | null>) {
    if (!action || typeof action.name !== 'string') continue;
    byName.set(action.name, typeof action.label === 'string' && action.label ? action.label : undefined);
  }
  return byName;
}

const NO_ACTIONS: ReadonlyMap<string, ServedActions> = new Map();

/**
 * The named objects' actions, read as the viewer through the host's adapter
 * (the definition the console's own pages read, from its cache). An object the
 * read refuses or does not know has no actions here. With no adapter, or no
 * object asked for, nothing is read.
 */
function useServedActions(objects: readonly string[], language: string): ReadonlyMap<string, ServedActions> {
  const adapter = useAdapter();
  const [served, setServed] = React.useState(NO_ACTIONS);
  // Keyed on the names themselves, never on the array's identity.
  const wanted = JSON.stringify([...new Set(objects)].sort());
  React.useEffect(() => {
    const names = JSON.parse(wanted) as string[];
    if (names.length === 0 || typeof adapter?.getObjectSchema !== 'function') return undefined;
    let cancelled = false;
    void Promise.all(
      names.map(async (name) => {
        try {
          return [name, servedActionsOf(await adapter.getObjectSchema(name))] as const;
        } catch {
          // Refused or unknown to this viewer: the title stays as it was.
          return [name, servedActionsOf(null)] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) setServed(new Map(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, wanted, language]);
  return served;
}

/**
 * The labels of the actions some tools are made from (`toolNames`) and of the
 * actions named outright (`actions`, as a pending-action row names its own).
 * An object's definition is read only for a name the bundle does not settle.
 */
function useActionLabels({
  toolNames = [],
  actions = [],
}: {
  toolNames?: readonly string[];
  actions?: readonly ActionRef[];
}): {
  ofTool: (toolName: string) => string | undefined;
  ofAction: (action: ActionRef) => string | undefined;
} {
  const { actionLabel } = useSafeFieldLabel();
  const { language } = useObjectTranslation();
  const translated = ({ objectName, actionName }: ActionRef): string | undefined =>
    actionLabel(objectName || undefined, actionName, '') || undefined;

  const unsettled: string[] = [];
  const settle = (action: ActionRef) => {
    if (action.objectName && !translated(action)) unsettled.push(action.objectName);
  };
  actions.forEach(settle);
  for (const toolName of new Set(toolNames)) {
    const read = readActionToolName(toolName);
    if (!read) continue;
    if ('action' in read) settle(read.action);
    else unsettled.push(...read.objects);
  }
  const served = useServedActions(unsettled, language);

  const ofAction = (action: ActionRef): string | undefined =>
    translated(action) ?? served.get(action.objectName)?.get(action.actionName);
  const ofTool = (toolName: string): string | undefined => {
    const read = readActionToolName(toolName);
    if (!read) return undefined;
    const action = 'action' in read ? read.action : declaredActionOf(toolName, read.objects, served);
    return action ? ofAction(action) : undefined;
  };
  return { ofTool, ofAction };
}

/** The title of a tool: its action's own label, else {@link humanizeToolName}. */
export type ToolTitle = (toolName: string) => string;

export function useToolTitle(toolNames: readonly string[], translate: ToolTitleTranslator): ToolTitle {
  const { ofTool } = useActionLabels({ toolNames });
  return (toolName) => ofTool(toolName) ?? humanizeToolName(toolName, translate);
}

/** The name of an action the row of a pending action names: its label, else its machine name. */
export function useActionName(
  rows: ReadonlyArray<{ object_name: string; action_name: string }>,
): (row: { object_name: string; action_name: string }) => string {
  const refOf = (row: { object_name: string; action_name: string }): ActionRef => ({
    objectName: row.object_name,
    actionName: row.action_name,
  });
  const { ofAction } = useActionLabels({ actions: rows.map(refOf) });
  return (row) => ofAction(refOf(row)) ?? row.action_name;
}
