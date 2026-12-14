// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The empty-menu advisory's user-facing sentence in the request's language
 * (ruling record 7667830637, option A, under ruling record 6819749037; the
 * pattern `finding-user-text.test.ts` pins for the security-posture rule):
 * `app-navigation-empty`'s catalog (`validate-app-shell-reach.user-text.ts`),
 * rendered from the rule's REAL finding in every platform locale, and carried
 * out of the publish door on an `app` write.
 */

import { describe, it, expect } from 'vitest';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { FINDING_USER_TEXT_CATALOG, findingUserMessage } from './finding-user-text.js';
import { APP_SHELL_REACH_USER_TEXT } from './validate-app-shell-reach.user-text.js';
import {
  APP_NAVIGATION_EMPTY,
  OBJECT_UNREACHABLE_FROM_NAVIGATION,
  OBJECT_WITHOUT_VIEW,
  validateAppNavigationPresent,
} from './validate-app-shell-reach.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

/** The one `app-navigation-empty` finding a stack of `apps` produces. */
const findingOf = (apps: unknown) => {
  const found = validateAppNavigationPresent({ apps }).filter((f) => f.rule === APP_NAVIGATION_EMPTY);
  expect(found).toHaveLength(1);
  return found[0]!;
};

describe('app-navigation-empty user text · the catalog', () => {
  it('holds a sentence for exactly the door-reaching id, in every platform locale, merged into the finding catalog', () => {
    expect(Object.keys(APP_SHELL_REACH_USER_TEXT)).toEqual(['app-navigation-empty']);
    expect(Object.keys(APP_SHELL_REACH_USER_TEXT[APP_NAVIGATION_EMPTY]!).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    expect(FINDING_USER_TEXT_CATALOG[APP_NAVIGATION_EMPTY]).toBe(APP_SHELL_REACH_USER_TEXT[APP_NAVIGATION_EMPTY]);
  });

  it('the file\'s CLI-only ids have no sentence and stay on the English message', () => {
    expect(FINDING_USER_TEXT_CATALOG[OBJECT_UNREACHABLE_FROM_NAVIGATION]).toBeUndefined();
    expect(FINDING_USER_TEXT_CATALOG[OBJECT_WITHOUT_VIEW]).toBeUndefined();
  });
});

describe('app-navigation-empty user text · rendered from the rule\'s real finding', () => {
  it('names the app by its stored label and renders a real translation in every platform locale', () => {
    const finding = findingOf([{ name: 'shebei_bao_xiu', label: '设备报修' }]);
    expect(finding.userTextParams).toEqual({ app: '设备报修' });

    const english = findingUserMessage(finding, ['en'])!;
    for (const tag of PLATFORM_LOCALE_TAGS) {
      const text = findingUserMessage(finding, [tag]);
      expect(text, tag).toBeTruthy();
      expect(text, tag).not.toMatch(/undefined|\$\{/);
      expect(text, tag).toContain('设备报修');
      // The sentence is for the person in Studio: no rule id, no API name, no code.
      expect(text, tag).not.toContain(APP_NAVIGATION_EMPTY);
      expect(text, tag).not.toContain('shebei_bao_xiu');
      expect(text, tag).not.toMatch(/[`{}[\]]|navigation:|objectName/);
      if (tag !== 'en') expect(text, tag).not.toBe(english);
    }
  });

  it('falls back to the API name when the label is absent, blank or an inline locale map', () => {
    for (const app of [
      { name: 'ops_hub' },
      { name: 'ops_hub', label: '  ' },
      { name: 'ops_hub', label: { en: 'Ops', 'zh-Hans': '运营' } },
    ]) {
      expect(findingOf([app]).userTextParams).toEqual({ app: 'ops_hub' });
    }
    // The map form of `apps` names the app by its key.
    expect(findingOf({ ops_hub: { label: 'Operations Hub' } }).userTextParams).toEqual({ app: 'Operations Hub' });
  });

  it('reads in Chinese for a zh-CN console, with the console\'s menu words', () => {
    const finding = findingOf([{ name: 'shebei_bao_xiu', label: '设备报修' }]);
    expect(findingUserMessage(finding, ['zh-CN'])).toContain('应用“设备报修”的菜单还是空的');
    expect(findingUserMessage(finding, ['en-US'])).toContain('The menu of the app "设备报修" is still empty');
  });
});

describe('app-navigation-empty user text · from the runtime gate to the wire field', () => {
  it('an app write with no menu entry carries the params out of the gate and renders a valid userMessage', () => {
    const result = runRuntimeAuthoringRules({ type: 'app', item: { name: 'shebei_bao_xiu', label: '设备报修' } });
    expect(result.errors).toEqual([]);
    const advisory = result.advisories.find((f) => f.rule === APP_NAVIGATION_EMPTY);
    expect(advisory, 'the gate returns the empty-menu advisory for this write').toBeDefined();
    expect(advisory!.userTextParams).toEqual({ app: '设备报修' });

    const issue = RuntimeAuthoringIssueSchema.parse({
      rule: advisory!.rule,
      path: advisory!.path,
      where: advisory!.where,
      message: advisory!.message,
      hint: advisory!.hint,
      severity: advisory!.severity,
      userMessage: findingUserMessage(advisory!, ['zh-CN', 'en']),
    });
    // The rule id and the developer channel stay as they were.
    expect(issue.rule).toBe('app-navigation-empty');
    expect(issue.message).toBe(advisory!.message);
    expect(issue.userMessage).toContain('应用“设备报修”的菜单还是空的');
  });
});
