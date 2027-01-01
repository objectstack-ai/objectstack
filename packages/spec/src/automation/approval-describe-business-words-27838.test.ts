// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27838] The approval node's describe text is the field help an admin reads
 * in the Studio flow inspector: the inspector renders the engine-published
 * JSON schema (`getApprovalNodeConfigJsonSchema`), each property's
 * `description` becomes the help line, and a help longer than two lines opens
 * clamped behind "Learn more". So the FIRST sentence is the one an admin
 * actually reads, and it must say what the setting does to the request in
 * business words.
 *
 * What is pinned is the absence of the engineer shapes in that first sentence
 * — a decision id, a backticked key, a quoted enum literal, a snake_case or
 * camelCase identifier, an organization symbol — on every description the
 * published schema carries, nested shapes included. The prose itself is not
 * pinned; later sentences may still name the sibling key or literal an author
 * has to write, and engineer detail lives in the JSDoc.
 */

import { describe, expect, it } from 'vitest';

import { getApprovalNodeConfigJsonSchema } from './approval.zod';

/** Every `description` in a JSON-schema tree, with the path that reached it. */
function descriptions(node: unknown, path: string, out: { path: string; text: string }[]): void {
  if (Array.isArray(node)) {
    node.forEach((child, i) => descriptions(child, `${path}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  // A retired key is no setting: the inspector draws no field for it, and its
  // description is the prescription an author reads when the parse refuses it.
  if (String((node as { description?: unknown }).description ?? '').startsWith('[REMOVED]')) return;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'description' && typeof value === 'string') out.push({ path: path || '(root)', text: value });
    else descriptions(value, path ? `${path}.${key}` : key, out);
  }
}

/** The text up to the first sentence stop. */
function firstSentence(text: string): string {
  return text.split(/\.(?:\s|$)/)[0] ?? '';
}

const ENGINEER_SHAPES: ReadonlyArray<[string, RegExp]> = [
  ['a decision id', /\bADR-\d+/],
  ['a backticked key or literal', /`/],
  ["a quoted enum literal such as 'admin_rescue'", /'[a-z]+(?:_[a-z]+)*'/],
  ['a snake_case identifier', /\b[a-z]+_[a-z_]+\b/],
  ['a camelCase identifier', /\b[a-z]+[A-Z][A-Za-z]*\b/],
  ['an organization symbol', /\$root|\$parent/],
];

const collected: { path: string; text: string }[] = [];
descriptions(getApprovalNodeConfigJsonSchema(), '', collected);

describe('approval describe text opens in business words', () => {
  it('reads the descriptions the designer renders, nested shapes included', () => {
    const paths = collected.map((d) => d.path);
    // Controls: a node-level key, an approver column, an escalation field and a
    // typed decision output, so a walk that stopped at the top level reds here.
    expect(paths).toContain('properties.excludeSubmitter');
    expect(paths.some((p) => p.endsWith('properties.resolveAs'))).toBe(true);
    expect(paths.some((p) => p.endsWith('properties.timeoutHours'))).toBe(true);
    expect(paths.some((p) => p.endsWith('properties.multiple'))).toBe(true);
  });

  it.each(ENGINEER_SHAPES)('no first sentence carries %s', (_label, shape) => {
    const offenders = collected
      .map((d) => ({ path: d.path, first: firstSentence(d.text) }))
      .filter((d) => shape.test(d.first));
    expect(offenders).toEqual([]);
  });
});

/** The text with every parenthesised aside removed. */
function withoutAsides(text: string): string {
  return text.replace(/\([^()]*\)/g, '');
}

/**
 * The expression roots an approver expression reads and the organization
 * symbols an approver column takes. An admin reading the help sees what each
 * one means in words; the spelling an author must type appears only as the
 * example in parentheses after it.
 */
const EXPRESSION_NAMES = /`|\bcurrent\.|\btrigger\.|\bvars\.|\$root|\$parent/;

describe('approval help names expressions only as examples', () => {
  it('the controls still name each expression, inside an aside', () => {
    const value = collected.find((d) => /properties\.value$/.test(d.path) && /current\./.test(d.text));
    expect(value?.text).toMatch(/\([^()]*`current\.[^()]*\)/);
    expect(value?.text).toMatch(/\([^()]*`trigger\.[^()]*\)/);
    expect(value?.text).toMatch(/\([^()]*`vars\.[^()]*\)/);
  });

  it('no description names an expression root or organization symbol outside an aside', () => {
    const offenders = collected
      .filter((d) => /\bcurrent\.|\btrigger\.|\bvars\.|\$root|\$parent/.test(d.text))
      .filter((d) => EXPRESSION_NAMES.test(withoutAsides(d.text)))
      .map((d) => ({ path: d.path, outside: withoutAsides(d.text) }));
    expect(offenders).toEqual([]);
  });
});
