// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The name of the AI tool a declarative action materialises as.
 *
 * An action opted in with `ai.exposed` becomes one AI tool. A top-level
 * (object-less) action's tool is `action_<action>`; an object-bound action's
 * tool is `action_<object>__<action>`, so one action name bound to several
 * objects names several tools. A provider admits at most 64 characters in a
 * tool name: a longer qualified name keeps its first 48 characters of
 * `<object>__<action>`, then `_`, then 8 lowercase hex characters of FNV-1a 32
 * over `<object>:<action>`, so every holder of the rule spells the same
 * 64-character name.
 *
 * {@link actionToolName} is byte-for-byte the cloud AI runtime's
 * `packages/service-ai/src/tools/action-tool-name.ts` (cloud `caa857a`), and
 * its test vectors are the cloud test's. The authoring-time
 * `ai-skill-tool-unresolved` lint reads the spelling from here; the cloud
 * runtime keeps its own copy until its follow-up imports this one, and the
 * shared vectors hold the two equal meanwhile. Names are taken as already snake_case (object and action names are):
 * no character is mapped and nothing is lower-cased. The hash reads UTF-16
 * code units, identical to UTF-8 bytes for ASCII names.
 *
 * {@link legacyActionToolName} is the spelling an object-bound action's tool
 * carried before the qualified name. The cloud runtime still resolves a claim
 * in that spelling to every action of that name, so a reader that judges a
 * claim accepts it beside the qualified one.
 *
 * This module derives; it registers nothing. It is distinct from the AI face
 * name (`face-name.ts`, ADR-0150 D6), the name an item is listed under on an
 * MCP server.
 */

/** The prefix every materialised action tool's name starts with. */
export const ACTION_TOOL_PREFIX = 'action_';

/** The separator between the object name and the action name of an object-bound action's tool. */
export const ACTION_TOOL_OBJECT_SEPARATOR = '__';

/** The longest tool name a provider admits; a name of exactly this length is not shortened. */
export const AI_TOOL_NAME_MAX_LENGTH = 64;

const SHORTENED_HASH_LENGTH = 8;

/** FNV-1a, 32-bit, as 8 lowercase hex characters. Pure and runtime-agnostic. */
function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(SHORTENED_HASH_LENGTH, '0');
}

/**
 * The tool name an action materialises as: `action_<action>` for a top-level
 * action, `action_<object>__<action>` for an object-bound one, shortened past
 * {@link AI_TOOL_NAME_MAX_LENGTH} characters (see the module header).
 */
export function actionToolName(
  action: { name: string; objectName?: string },
  prefix: string = ACTION_TOOL_PREFIX,
): string {
  if (!action.objectName) return `${prefix}${action.name}`;
  const qualified = `${action.objectName}${ACTION_TOOL_OBJECT_SEPARATOR}${action.name}`;
  const full = `${prefix}${qualified}`;
  if (full.length <= AI_TOOL_NAME_MAX_LENGTH) return full;
  const headLength = Math.max(0, AI_TOOL_NAME_MAX_LENGTH - prefix.length - 1 - SHORTENED_HASH_LENGTH);
  const hash = fnv1a32Hex(`${action.objectName}:${action.name}`);
  return `${prefix}${qualified.slice(0, headLength)}_${hash}`;
}

/**
 * The legacy spelling of an action's tool, `action_<action>` whatever object
 * the action is bound to. The cloud runtime resolves a claim in this spelling
 * to every action of that name; for a top-level action it equals
 * {@link actionToolName}.
 */
export function legacyActionToolName(action: { name: string }, prefix: string = ACTION_TOOL_PREFIX): string {
  return `${prefix}${action.name}`;
}
