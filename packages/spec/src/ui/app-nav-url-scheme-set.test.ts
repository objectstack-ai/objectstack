// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a `type: 'url'` app navigation entry's `url` may open: an `http://` or
 * `https://` URL, a `mailto:` address, or an in-app path that starts with a
 * single `/`. Everything else is refused at parse (`appNavUrlRefusal` in
 * `navigation-target.ts`, mounted on `UrlNavItemSchema.url`).
 *
 * Every refusal is pinned by its Zod issue path and its first sentence, at the
 * branch schema, inside a nested navigation tree, and through the stack parse
 * `os validate` runs, so the reach is the public door's. Acceptance is pinned
 * as hard as refusal: every address form the repository's own navigation
 * writes (http(s) URLs, rooted in-app paths with a query) still parses.
 */

import { describe, it, expect } from 'vitest';

import { ObjectStackDefinitionSchema } from '../stack.zod';
import { NavigationItemSchema, UrlNavItemSchema } from './app.zod';

const SUBJECT = "A `type: 'url'` navigation entry's `url`";

/** The message's first sentence: everything up to the first `. ` outside a code span. */
function firstSentence(message: string): string {
  let inCode = false;
  for (let i = 0; i < message.length; i += 1) {
    if (message[i] === '`') inCode = !inCode;
    if (!inCode && message[i] === '.' && (message[i + 1] === ' ' || i === message.length - 1)) {
      return message.slice(0, i + 1);
    }
  }
  return message;
}

type Issue = { code: string; path: PropertyKey[]; message: string };
const issuesOf = (r: { success: boolean; error?: { issues: unknown[] } }): Issue[] =>
  (r.success ? [] : (r.error?.issues ?? [])) as Issue[];

const entry = (url: string) => ({ id: 'nav_link', type: 'url' as const, label: 'Link', url });

const ACCEPTED: ReadonlyArray<readonly [string, string]> = [
  ['an https URL', 'https://help.example.com/service'],
  ['an http URL', 'http://intranet.example.com'],
  ['an upper-case scheme', 'HTTPS://example.com'],
  ['a mailto address', 'mailto:support@example.com'],
  ['a rooted in-app path', '/apps/setup/system/settings/company'],
  ['a rooted in-app path with a query', '/organizations?manage=1'],
];

/** [case, url, the first sentence after the subject]. */
const REFUSED: ReadonlyArray<readonly [string, string, string]> = [
  ['javascript:', 'javascript:void(0)', ' opens with `javascript:`, a scheme a url target never opens.'],
  ['JAVASCRIPT: in upper case', 'JAVASCRIPT:void(0)', ' opens with `JAVASCRIPT:`, a scheme a url target never opens.'],
  ['a leading space', ' javascript:void(0)', ' starts with a space or a control character.'],
  ['a leading control character', '\u0001javascript:void(0)', ' starts with a space or a control character.'],
  ['a tab inside the scheme', 'java\tscript:void(0)', ' must not contain a tab, line feed or carriage return.'],
  ['data:', 'data:text/plain,hello', ' opens with `data:`, a scheme a url target never opens.'],
  ['vbscript:', 'vbscript:msgbox', ' opens with `vbscript:`, a scheme a url target never opens.'],
  ['tel: (no authored navigation url writes one)', 'tel:+15550100', ' opens with `tel:`, a scheme a url target never opens.'],
  ['a scheme spelled like an inherited object member', 'constructor:x', ' opens with `constructor:`, a scheme a url target never opens.'],
  ['a protocol-relative //host', '//example.com/x', ' opens with `//`, which is protocol-relative, not an in-app path.'],
  ['a backslash after the slash', '/\\example.com', ' opens with `/` followed by a backslash, which the browser reads as `//`.'],
  ['https without the //', 'https:example.com', ' opens with `https:` but not `https://`.'],
  ['a ./ path', './thanks', ' opens with `./`, a path relative to whichever page the member is on.'],
  ['a template', '${ctx.origin}/x', ' opens with `${`, a template, and a navigation url is opened exactly as written.'],
  ['a bare relative target', 'thanks', ' opens with neither an admitted scheme nor `/`.'],
  ['the empty string', '', ' is empty.'],
];

describe("UrlNavItemSchema.url: the admitted set", () => {
  for (const [name, url] of ACCEPTED) {
    it(`ACCEPTS ${name}: ${url}`, () => {
      const r = UrlNavItemSchema.safeParse(entry(url));
      expect(issuesOf(r)).toEqual([]);
      expect(r.success && r.data.url).toBe(url);
    });
  }

  for (const [name, url, rest] of REFUSED) {
    it(`REFUSES ${name}`, () => {
      const issues = issuesOf(UrlNavItemSchema.safeParse(entry(url)));
      expect(issues.map((i) => [i.code, i.path])).toEqual([['custom', ['url']]]);
      expect(firstSentence(issues[0].message)).toBe(`${SUBJECT}${rest}`);
      // Every refusal ends with the admitted set, as the fix to write.
      expect(issues[0].message).toContain('or an in-app path that starts with a single `/`');
    });
  }
});

describe('the rule reaches every door that parses a navigation entry', () => {
  it('a url entry nested in a group is refused at its own path', () => {
    const r = NavigationItemSchema.safeParse({
      id: 'grp',
      type: 'group',
      label: 'Group',
      children: [entry('javascript:void(0)')],
    });
    const issues = issuesOf(r);
    expect(issues.map((i) => [i.code, i.path])).toEqual([['custom', ['children', 0, 'url']]]);
    expect(firstSentence(issues[0].message)).toBe(`${SUBJECT} opens with \`javascript:\`, a scheme a url target never opens.`);
  });

  const stack = (url: string) => ({
    manifest: { id: 'com.example.navurl', name: 'navurl', version: '1.0.0', type: 'app' },
    apps: [{ name: 'nav_url_app', label: 'Nav URL', navigation: [entry(url)] }],
  });

  it('the stack parse `os validate` runs refuses it at apps.0.navigation.0.url', () => {
    const issues = issuesOf(ObjectStackDefinitionSchema.safeParse(stack('javascript:void(0)')));
    const hit = issues.filter((i) => i.path.join('.') === 'apps.0.navigation.0.url');
    expect(hit.map((i) => i.code)).toEqual(['custom']);
    expect(firstSentence(hit[0].message)).toBe(`${SUBJECT} opens with \`javascript:\`, a scheme a url target never opens.`);
  });

  it('CONTROL: the same stack with an in-app path parses clean at that path', () => {
    const issues = issuesOf(ObjectStackDefinitionSchema.safeParse(stack('/apps/nav_url_app/help')));
    expect(issues.filter((i) => i.path.join('.').startsWith('apps.0.navigation'))).toEqual([]);
  });
});
