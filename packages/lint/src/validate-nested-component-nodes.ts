// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The node keys of a page component NESTED in another one (#45095).
 *
 * ## What was missing
 *
 * `PageComponentSchema` is a closed shape, so a component standing directly in
 * a region or a slot is refused for a misspelled or retired key, or for a value
 * a key does not take. A component inside a card, a tab or any other container
 * sits in `properties.children` (or `footer`, or `items[].children`), and each
 * of those positions is `z.array(z.unknown())`: the parse never reaches it.
 * `clasName`, or the long-retired `responsive`, passed every door there, and
 * the page did not do what its author wrote.
 *
 * ## What this rule does
 *
 * It parses every nested component with `PageComponentSchema` itself, so there
 * is no second list of node keys, and a key retired tomorrow is reported here
 * with its own prescription. Two of the schema's verdicts are left to the rule
 * that already judges them at every depth: `type`
 * (`validate-component-types.ts`) and `properties`
 * (`validate-component-props.ts`). A component directly in a region or a slot
 * is the parse's, and yields nothing here.
 *
 * ## Why a warning
 *
 * The renderer hands a component every key its node carries, so a widget a
 * project registers can read a key of its own from a nested node, where nothing
 * has refused it so far. The verdict cannot tell that one from a slip, and its
 * fix is the same for both: such an input belongs in `properties`, which
 * reaches the widget at every position. Refusing the save would stop pages that
 * work today, which is a narrowing for the maintainer to decide.
 */

import { ComponentPropsMap, PageComponentSchema } from '@objectstack/spec/ui';
import type { UserTextParams } from './finding-user-text.js';
import { walkPageComponents, type AnyRec } from './page-walk.js';
import { recordsOf } from './object-graph.js';
import { blockName } from './validate-component-types.js';
import { describeIssue, type LintZodIssue } from './zod-issue-format.js';

/** A nested page component whose own keys its schema refuses. */
export const COMPONENT_NODE_INVALID = 'component-node-invalid';

export interface NestedComponentNodeFinding {
  severity: 'warning';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `page "sales_home" · block "Notes" · element:text`. */
  where: string;
  /** Config path, e.g. `pages[0].regions[0].components[0].properties.children[1].clasName`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /** What the finding's user sentence interpolates (`validate-nested-component-nodes.user-text.ts`). */
  userTextParams: UserTextParams;
}

interface NodeSchema {
  safeParse(value: unknown): { success: boolean; error?: { issues: ReadonlyArray<LintZodIssue> } };
}

const NODE_SCHEMA = PageComponentSchema as unknown as NodeSchema;
const PROPS_ROWS = ComponentPropsMap as unknown as Record<string, { readonly shape?: Record<string, unknown> } | undefined>;

/** The node keys another rule judges at every depth. */
const JUDGED_ELSEWHERE: ReadonlySet<PropertyKey> = new Set(['type', 'properties']);

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Did the walk reach this component through another component's `properties`? */
const isNested = (path: string): boolean => path.includes('.properties.');

/**
 * The closed shape's own answer about ONE key, cut before its closing
 * sentences: those describe the parse that refuses a key, which is not what
 * happens to a nested one.
 */
function unknownKeyVerdict(key: string, value: unknown): string {
  const parsed = NODE_SCHEMA.safeParse({ type: 'element:divider', [key]: value });
  const issue = parsed.error?.issues.find((i) => i.code === 'unrecognized_keys');
  const text = issue?.message ?? `Unrecognized key(s) on this page component: \`${key}\`.`;
  const end = text.indexOf(' Keys retired before ');
  return end > 0 ? text.slice(0, end) : text;
}

/**
 * The key a verdict tells the author to write instead: the rename it guesses,
 * the canonical visibility key, or a retired key's successor (`events` has none).
 * A lower-case "use `X`" is an aside about something else ("to hide the whole
 * component, use `visibleWhen`", said of `disabled`), so it names no successor.
 */
const insteadIn = (verdict: string): string | undefined =>
  /(?:Did you mean `[^`]+` → |the canonical key is |Use |use the sibling |Rename the key to )`([^`]+)`/.exec(verdict)?.[1];

/** A `retiredKey()` tombstone's issue: `invalid_type` expecting `never`. */
const isRetired = (issue: LintZodIssue): boolean =>
  issue.code === 'invalid_type' && (issue as { readonly expected?: unknown }).expected === 'never';

const hasOwn = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

interface RetiredProp {
  /** The tombstone's prescription. */
  readonly retired: string;
  /** What it says to write instead, as a path on the node (`dataSource.object`, `properties.resizable`), or nothing. */
  readonly instead?: string;
}

/**
 * What this block type's props say about `key`, written one level too high:
 * a live prop, or a retired one, whose tombstone is a member of the row too
 * and refuses it inside `properties` with the prescription returned here.
 */
function propOf(type: string | undefined, key: string): 'live' | RetiredProp | undefined {
  const shape = type === undefined ? undefined : PROPS_ROWS[type]?.shape;
  if (shape === undefined || !hasOwn(shape, key)) return undefined;
  // A tombstone refuses every value, so any one asks the question.
  const issue = (shape[key] as NodeSchema).safeParse('').error?.issues.find((i) => i.path.length === 0 && isRetired(i));
  if (issue === undefined) return 'live';
  // The codemod rewrites `properties`, not a key written beside it.
  const end = issue.message.indexOf(' Run `os migrate meta');
  const retired = end > 0 ? issue.message.slice(0, end) : issue.message;
  const instead = insteadIn(retired);
  // The prescription speaks from inside `properties`, so a prop it names is written there.
  return {
    retired,
    ...(instead !== undefined && { instead: hasOwn(shape, instead) ? `properties.${instead}` : instead }),
  };
}

function unknownKeyHint(key: string, type: string | undefined, verdict: string, prop: 'live' | RetiredProp | undefined): string {
  if (typeof prop === 'object') {
    return `Do not move \`${key}\` into \`properties\`, where it is refused: ${prop.retired}` +
      (prop.instead?.startsWith('properties.') ? ` Write \`${prop.instead.slice('properties.'.length)}\` inside \`properties\`, not beside it.` : '');
  }
  if (prop === 'live') {
    return `Move \`${key}\` into \`properties\`: it is a prop of \`${type}\`, and props are written there.`;
  }
  const rename = /Did you mean `[^`]+` → `([^`]+)`\?/.exec(verdict)?.[1];
  if (rename !== undefined) return `Rename \`${key}\` → \`${rename}\`.`;
  // The shape answers some keys with a prescription of its own (a bullet).
  if (verdict.includes('\n  • ')) return `Write what the verdict above names in place of \`${key}\`.`;
  return type !== undefined && PROPS_ROWS[type] !== undefined
    ? `Delete \`${key}\`: neither the component node nor \`${type}\`'s props declare it.`
    : `Delete \`${key}\`, or, if your own component reads it, write it inside \`properties\`, which reaches the component.`;
}

export function validateNestedComponentNodes(stack: AnyRec): NestedComponentNodeFinding[] {
  const findings: NestedComponentNodeFinding[] = [];
  if (!isRec(stack)) return findings;

  const pages = recordsOf(stack.pages);
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi];
    if (!isRec(page)) continue;
    const pageName = strName(page.name) ?? `#${pi}`;

    for (const { component, path } of walkPageComponents(page, `pages[${pi}]`)) {
      if (!isNested(path)) continue;
      const parsed = NODE_SCHEMA.safeParse(component);
      if (parsed.success) continue;

      const type = strName(component.type);
      const named = blockName(component);
      const where = `page "${pageName}" · ${named === undefined ? '' : `block "${named}" · `}${type ?? 'a block with no type'}`;
      const report = (at: string, message: string, hint: string, problem: 'key' | 'prop' | 'value', suggestion = '') => {
        findings.push({
          severity: 'warning',
          rule: COMPONENT_NODE_INVALID,
          where,
          path: `${path}.${at}`,
          message,
          hint,
          userTextParams: {
            page: strName(page.label)?.trim() ? strName(page.label)! : pageName,
            block: named ?? '',
            type: type ?? '',
            setting: at,
            problem,
            suggestion,
          },
        });
      };

      for (const issue of parsed.error?.issues ?? []) {
        if (issue.path.length > 0 && JUDGED_ELSEWHERE.has(issue.path[0]!)) continue;

        if (issue.path.length === 0 && issue.code === 'unrecognized_keys') {
          for (const key of issue.keys ?? []) {
            const verdict = unknownKeyVerdict(key, component[key]);
            const prop = propOf(type, key);
            report(
              key,
              `${verdict} Directly in a region this block would be refused; inside another block it is saved, ` +
                `and \`${key}\` may do nothing on the page.`,
              unknownKeyHint(key, type, verdict, prop),
              prop === 'live' ? 'prop' : 'key',
              typeof prop === 'object' ? prop.instead : insteadIn(verdict),
            );
          }
          continue;
        }

        const at = issue.path.map(String).join('.');
        if (isRetired(issue)) {
          report(at, issue.message, `Apply the prescription above: \`${at}\` is retired on every page component.`, 'key', insteadIn(issue.message));
          continue;
        }
        report(
          at,
          `${at}: ${describeIssue(issue, component).replace(/\.$/, '')}. Directly in a region this block would be refused; inside ` +
            'another block it is saved, and the setting may do nothing on the page.',
          `Give \`${at}\` a value the page component accepts, or delete it.`,
          'value',
        );
      }
    }
  }

  return findings;
}
