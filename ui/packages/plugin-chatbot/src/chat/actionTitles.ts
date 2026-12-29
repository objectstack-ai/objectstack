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
 * definition, a string or a map by language. Where neither names the action
 * there is no label, and the caller keeps the title it had.
 *
 * Two objects may each have a "Close", so in the chat an action's label comes
 * with its object's ({@link ToolTitleParts}), from the same two sources, else
 * the object's machine name.
 */
import * as React from 'react';
import {
  ACTION_TOOL_OBJECT_SEPARATOR,
  ACTION_TOOL_PREFIX,
  AI_TOOL_NAME_MAX_LENGTH,
  actionToolName,
} from '@objectstack/spec/ai';
import { pickLocalized, useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { useAdapter } from '@object-ui/react';
import { humanizeToolName, type ToolTitleTranslator } from '../tool-display';

/** An action by its two names; `objectName` is empty for an action on no object. */
export interface ActionRef {
  objectName: string;
  actionName: string;
}

/** A served object definition's label, and its actions' by name. Each is a string or a map by language. */
interface ServedObject {
  label?: unknown;
  actions: ReadonlyMap<string, unknown>;
}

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
  served: ReadonlyMap<string, ServedObject>,
): ActionRef | undefined {
  const matches: ActionRef[] = [];
  for (const objectName of objects) {
    for (const actionName of served.get(objectName)?.actions.keys() ?? []) {
      if (actionToolName({ name: actionName, objectName }) === toolName) matches.push({ objectName, actionName });
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

/** What a served object definition says of its label and its actions'. */
function servedObjectOf(schema: unknown): ServedObject {
  const { label, actions } = (schema ?? {}) as { label?: unknown; actions?: unknown };
  const byName = new Map<string, unknown>();
  for (const action of (Array.isArray(actions) ? actions : []) as Array<{ name?: unknown; label?: unknown } | null>) {
    if (action && typeof action.name === 'string') byName.set(action.name, action.label);
  }
  return { label, actions: byName };
}

const NOTHING_SERVED: ReadonlyMap<string, ServedObject> = new Map();

/**
 * The named objects' definitions, read as the viewer through the host's adapter
 * (the definition the console's own pages read, from its cache). An object the
 * read refuses or does not know has no label and no actions here. With no
 * adapter, or no object asked for, nothing is read.
 */
function useServedObjects(objects: readonly string[], language: string): ReadonlyMap<string, ServedObject> {
  const adapter = useAdapter();
  const [served, setServed] = React.useState(NOTHING_SERVED);
  // Keyed on the names themselves, never on the array's identity.
  const wanted = JSON.stringify([...new Set(objects)].sort());
  React.useEffect(() => {
    const names = JSON.parse(wanted) as string[];
    if (names.length === 0 || typeof adapter?.getObjectSchema !== 'function') return undefined;
    let cancelled = false;
    void Promise.all(
      names.map(async (name) => {
        try {
          return [name, servedObjectOf(await adapter.getObjectSchema(name))] as const;
        } catch {
          // Refused or unknown to this viewer: the title stays as it was.
          return [name, servedObjectOf(null)] as const;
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
 * The labels of the actions some tools are made from (`toolNames`), with their
 * objects', and of the actions named outright (`actions`, as a pending-action
 * row names its own). An object's definition is read only for a name the
 * bundle does not settle.
 */
function useActionLabels({
  toolNames = [],
  actions = [],
}: {
  toolNames?: readonly string[];
  actions?: readonly ActionRef[];
}): {
  ofTool: (toolName: string) => { action: string; object?: string } | undefined;
  ofAction: (action: ActionRef) => string | undefined;
} {
  const { actionLabel, objectLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  const translated = ({ objectName, actionName }: ActionRef): string =>
    actionLabel(objectName || undefined, actionName, '');
  const translatedObject = (name: string): string => objectLabel({ name, label: '' });

  const unsettled: string[] = [];
  for (const action of actions) {
    if (action.objectName && !translated(action)) unsettled.push(action.objectName);
  }
  for (const toolName of new Set(toolNames)) {
    const read = readActionToolName(toolName);
    if (!read) continue;
    if (!('action' in read)) unsettled.push(...read.objects);
    else if (read.action.objectName && !(translated(read.action) && translatedObject(read.action.objectName))) {
      unsettled.push(read.action.objectName);
    }
  }
  const served = useServedObjects(unsettled, language);
  /** A served label as an action button reads it. */
  const written = (label: unknown): string => pickLocalized(label, language).trim();

  const ofAction = (action: ActionRef): string | undefined =>
    translated(action) || written(served.get(action.objectName)?.actions.get(action.actionName)) || undefined;
  const ofTool = (toolName: string) => {
    const read = readActionToolName(toolName);
    if (!read) return undefined;
    const ref = 'action' in read ? read.action : declaredActionOf(toolName, read.objects, served);
    const action = ref && ofAction(ref);
    if (!ref || !action) return undefined;
    const { objectName } = ref;
    return {
      action,
      object: objectName ? translatedObject(objectName) || written(served.get(objectName)?.label) || objectName : undefined,
    };
  };
  return { ofTool, ofAction };
}

/**
 * How the chat names a tool. `object` is set only beside an action's own label:
 * a title made from the tool's name already has the object in it.
 */
export interface ToolTitleParts {
  title: string;
  object?: string;
}

/** A tool's name: its action's own label and object, else {@link humanizeToolName}. */
export type ToolTitle = (toolName: string) => ToolTitleParts;

export function useToolTitle(toolNames: readonly string[], translate: ToolTitleTranslator): ToolTitle {
  const { ofTool } = useActionLabels({ toolNames });
  return (toolName) => {
    const label = ofTool(toolName);
    return label
      ? { title: label.action, object: label.object }
      : { title: humanizeToolName(toolName, translate) };
  };
}

/**
 * The names of a list's steps, by tool name. The label alone, since the steps
 * are joined by the ` · ` that joins a card's title to its object; the object
 * follows in brackets only where two tools of the list have one label.
 */
export function stepTitlesOf(toolNames: readonly string[], toolTitle: ToolTitle): ReadonlyMap<string, string> {
  const parts = [...new Set(toolNames)].map((name) => ({ name, ...toolTitle(name) }));
  return new Map(
    parts.map(({ name, title, object }) => {
      const shared = parts.some((other) => other.name !== name && other.title === title);
      return [name, (shared && object ? `${title} (${object})` : title) || name] as const;
    }),
  );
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
