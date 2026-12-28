// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45979] Judge the TRANSLATED sentences of a hook's and an action's declared
 * refusals, as the declared sentence is judged:
 *
 *  - `hooks.HOOK.refusals.CODE.message` and `….reasons.REASON.message`;
 *  - `objects.OBJECT._actions.ACTION.refusals.…`, or
 *    `globalActions.ACTION.refusals.…` for an action with no object.
 *
 * The runtime picks the translation first and fills its `{{ }}` holes from the
 * throw's `params`, so a slip there costs the reader of that language the
 * translation, and the declared sentence passing says nothing about it. The
 * translation's own schema takes any string: only the declaration knows the
 * params. Both halves the declared sentence gets are applied, over the entry's
 * own `params`:
 *
 *  1. the parse half: with no `params` a `{{ }}` hole is refused, and with
 *     `params` a hole over another name and a single-brace token are
 *     (`closedScopeTemplateRefusal`);
 *  2. the compile half (`sentenceRefusals`): logic, an unknown formatter, an
 *     empty hole and a `currency` formatter with no code.
 *
 * Every finding is an ERROR, the severity the declared sentence gets, so
 * `objectstack validate` and `compile` fail. A translation of a hook, an
 * action, a code or a reason the stack does not declare is not judged here:
 * its params are unknown, and `translation-target-unknown` names it. Neither
 * is an empty one, the untranslated slot `os i18n extract` writes.
 *
 * The publish gate's `translation` write does not run this: that door holds no
 * hooks and no top-level actions. The runtime's fallback covers such a save.
 */

import { closedScopeTemplateRefusal } from '@objectstack/spec/automation';
import {
  ACTION_REFUSAL_MESSAGE_HOLE_REFUSED,
  HOOK_REFUSAL_MESSAGE_HOLE_REFUSED,
  HOOK_REFUSAL_MESSAGE_WITHOUT_HOLE,
} from '@objectstack/spec/data';
import { recordsOf } from './object-graph.js';
import type { ExprIssue } from './validate-expressions.js';
import { isRec, paramsOf, sentenceRefusals, type SentenceSubject } from './validate-hook-refusal-templates.js';

type AnyRec = Record<string, unknown>;

/** A bundle key as a config-path member: `.en`, or `["zh-CN"]` for a tag carrying `-`. */
const memberPath = (key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`);

/** One declared refusal catalogue, and where a bundle holds its translations. */
interface RefusalDeclaration {
  readonly noun: SentenceSubject;
  /** How a finding names the declaration. */
  readonly label: string;
  /** The keys from a locale's data down to the declaration's own node. */
  readonly address: readonly string[];
  readonly refusals: AnyRec;
}

/** What a refusal says of the two slots. */
const SLOT: Record<SentenceSubject, { slot: string; holeRefused: string }> = {
  hook: { slot: "A hook refusal's translated `message`", holeRefused: HOOK_REFUSAL_MESSAGE_HOLE_REFUSED },
  action: { slot: "An action refusal's translated `message`", holeRefused: ACTION_REFUSAL_MESSAGE_HOLE_REFUSED },
};

/** The object names an object-less action may carry, as `isObjectLessActionKey` (`@objectstack/objectql`) reads them. */
const OBJECT_LESS: ReadonlySet<string> = new Set(['', 'global', '*']);

/** The first of `names` that is a non-empty string. */
const firstName = (...names: unknown[]): string => names.find((n): n is string => typeof n === 'string' && n !== '') ?? '';

/** Every hook and action of `stack` that declares `refusals`; an address declared twice is read at its first place. */
function refusalDeclarations(stack: AnyRec): RefusalDeclaration[] {
  const out = new Map<string, RefusalDeclaration>();
  const add = (declaration: RefusalDeclaration): void => {
    const key = JSON.stringify(declaration.address);
    if (!out.has(key)) out.set(key, declaration);
  };
  for (const hook of recordsOf(stack.hooks)) {
    if (typeof hook.name !== 'string' || !isRec(hook.refusals)) continue;
    add({ noun: 'hook', label: `hook "${hook.name}"`, address: ['hooks', hook.name], refusals: hook.refusals });
  }
  const addAction = (action: AnyRec, parent?: unknown): void => {
    if (typeof action.name !== 'string' || !isRec(action.refusals)) return;
    // The runtime's owner ladder: `objectName`, then the object it sits on.
    const objectName = firstName(action.objectName, action.object, parent);
    const bound = !OBJECT_LESS.has(objectName);
    add({
      noun: 'action',
      label: `${bound ? `object "${objectName}" · ` : ''}action "${action.name}"`,
      address: bound ? ['objects', objectName, '_actions', action.name] : ['globalActions', action.name],
      refusals: action.refusals,
    });
  };
  for (const action of recordsOf(stack.actions)) addAction(action);
  for (const object of recordsOf(stack.objects)) {
    for (const action of recordsOf(object.actions)) addAction(action, object.name);
  }
  return [...out.values()];
}

/** Every reason one translated sentence is refused, over the declared entry's `params`. */
function translationRefusals(text: string, params: readonly string[], noun: SentenceSubject): string[] {
  const { slot, holeRefused } = SLOT[noun];
  if (params.length === 0) return HOOK_REFUSAL_MESSAGE_WITHOUT_HOLE.test(text) ? [] : [holeRefused];
  const scope = closedScopeTemplateRefusal(text, { slot, roots: params });
  // One finding at a time, as the parse stops before the compile half there: a
  // single-brace token is named by both.
  return scope !== undefined ? [scope] : sentenceRefusals(text, noun, true).map((r) => r.message);
}

/** The own property of `node` at `key`, or `undefined`: a bundle key is data, never an inherited member. */
const own = (node: unknown, key: string): unknown =>
  (isRec(node) && Object.prototype.hasOwnProperty.call(node, key) ? node[key] : undefined);

/** Every finding the translated refusal sentences of `stack.translations` draw (see the module header). */
export function refusalTranslationTemplateIssues(stack: AnyRec): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const bundles = Array.isArray(stack.translations) ? stack.translations : [];
  if (bundles.length === 0) return issues;
  const declarations = refusalDeclarations(stack);
  bundles.forEach((bundle: unknown, bi: number) => {
    if (!isRec(bundle)) return;
    for (const [locale, data] of Object.entries(bundle)) {
      for (const { noun, label, address, refusals } of declarations) {
        const node = [...address, 'refusals'].reduce<unknown>(own, data);
        if (!isRec(node)) continue;
        for (const [code, translated] of Object.entries(node)) {
          const entry = own(refusals, code);
          if (!isRec(entry) || !isRec(translated)) continue;
          const params = paramsOf(entry);
          const judge = (keys: readonly string[], text: unknown): void => {
            if (typeof text !== 'string' || text.trim() === '') return;
            for (const message of translationRefusals(text, params, noun)) {
              issues.push({
                where: `locale "${locale}" · ${label} refusals.${keys.join('.')}`,
                path: `translations[${bi}]${[locale, ...address, 'refusals', ...keys].map(memberPath).join('')}`,
                message,
                source: text,
                severity: 'error',
              });
            }
          };
          judge([code, 'message'], translated.message);
          if (!isRec(translated.reasons)) continue;
          for (const [reason, sentence] of Object.entries(translated.reasons)) {
            if (own(entry.reasons, reason) === undefined) continue;
            judge([code, 'reasons', reason, 'message'], own(sentence, 'message'));
          }
        }
      }
    }
  });
  return issues;
}
