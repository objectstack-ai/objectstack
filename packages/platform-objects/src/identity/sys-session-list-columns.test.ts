// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `sys_session`'s session-listing views must let an administrator tell two
// sessions of one user apart. Without the device and the last request, two
// rows read the same user, organization and creation minute, and the admin
// who meant to end one session revokes both.
//
// Pinned here, at the declaration: both views that list live sessions carry
// `device` and `last_activity_at`, every column names a declared field, and no
// column names the `internal` bearer token. `device` (ruling 7406030545) names
// the browser and the system in words, read from `user_agent`, which stays on
// the record as plain text with no `format` (ruling 6455478505).

import { describe, it, expect } from 'vitest';
import { ExpressionEngine } from '@objectstack/formula';
import { SysSession } from './sys-session.object.js';
import { enObjects } from '../apps/translations/en.objects.generated.js';
import { zhCNObjects } from '../apps/translations/zh-CN.objects.generated.js';

type ViewLike = { columns?: unknown };
const views = (SysSession as any).listViews as Record<string, ViewLike>;
const fields = (SysSession as any).fields as Record<string, { internal?: boolean }>;

const columnsOf = (view: string): string[] => {
  const cols = views[view]?.columns;
  expect(Array.isArray(cols), `sys_session.listViews.${view}.columns`).toBe(true);
  return cols as string[];
};

const LIVE_SESSION_VIEWS = ['all_sessions', 'mine'] as const;

describe('sys_session list views tell one user\'s sessions apart', () => {
  it.each(LIVE_SESSION_VIEWS)('%s shows the device in words (device) and the last request (last_activity_at)', (view) => {
    const cols = columnsOf(view);
    expect(cols).toContain('device');
    expect(cols).toContain('last_activity_at');
    // The raw user agent is not drawn beside it: a one-line cell cuts it
    // before the part that tells browsers apart. It stays on the record page.
    expect(cols).not.toContain('user_agent');
  });

  it('the revoked audit view is left as it was', () => {
    expect(columnsOf('revoked')).toEqual(['user_id', 'ip_address', 'revoked_at', 'revoke_reason', 'created_at']);
  });

  it('both columns are declared fields of the object', () => {
    expect(fields.device).toBeDefined();
    expect(fields.last_activity_at).toBeDefined();
  });

  it.each(Object.keys(views))('%s names only declared, non-internal fields', (view) => {
    for (const col of columnsOf(view)) {
      expect(fields[col], `sys_session.listViews.${view} column ${col}`).toBeDefined();
      expect(fields[col]?.internal, `sys_session.listViews.${view} column ${col}`).not.toBe(true);
    }
  });
});

// The console draws the OBJECT description as the subtitle of every list view,
// the `revoked` audit view included, so it may not claim the sessions are
// active. Pinned at the source and in the en and zh-CN bundles the subtitle is
// read from.
describe('sys_session description holds on every list view, revoked included', () => {
  const ACTIVE = { en: /\bactive\b/i, 'zh-CN': /活跃|活動|有效/ } as const;
  const descriptions = {
    source: (SysSession as any).description as string,
    en: enObjects.sys_session?.description as string,
    'zh-CN': zhCNObjects.sys_session?.description as string,
  };

  it.each(Object.entries(descriptions))('%s description is declared and does not say active', (where, text) => {
    expect(typeof text, `sys_session description (${where})`).toBe('string');
    expect(text.trim().length, `sys_session description (${where})`).toBeGreaterThan(0);
    const rule = where === 'zh-CN' ? ACTIVE['zh-CN'] : ACTIVE.en;
    expect(text, `sys_session description (${where})`).not.toMatch(rule);
  });
});

// `device` is a text formula computed on every read from `user_agent`, so it
// stores nothing and follows the record. Evaluated here the way the engine's
// read path evaluates a formula field (`applyFormulaPlan`, `@objectstack/objectql`):
// `ExpressionEngine.evaluate(expression, { now, record })` on the stored row,
// `null` when the result is not `ok`.
describe('sys_session device names the browser and the system, read from the user agent', () => {
  type FieldDef = { type?: string; returnType?: string; format?: unknown; expression?: unknown };
  const device = (SysSession as any).fields.device as FieldDef;
  const userAgent = (SysSession as any).fields.user_agent as FieldDef;
  const expression = typeof device.expression === 'string'
    ? { dialect: 'cel' as const, source: device.expression }
    : device.expression as { dialect: 'cel'; source: string };

  const deviceOf = (row: Record<string, unknown>): unknown => {
    const r = ExpressionEngine.evaluate(expression, { now: new Date(), record: row });
    return r.ok ? r.value : null;
  };

  it('is a text formula (no stored column) over a user agent kept as plain text with no format', () => {
    expect(device.type).toBe('formula');
    expect(device.returnType).toBe('text');
    expect(userAgent.type).toBe('textarea');
    expect(userAgent.format).toBeUndefined();
    expect(device.format).toBeUndefined();
  });

  it('compiles within the formula bounds and reads only user_agent', () => {
    expect(ExpressionEngine.compile(expression).ok).toBe(true);
    const reads = [...new Set([...expression.source.matchAll(/record\.([A-Za-z_][A-Za-z0-9_.]*)/g)].map((m) => m[1]))];
    expect(reads).toEqual(['user_agent']);
  });

  it('classifies with contains alone: no regular expression', () => {
    expect(expression.source).toMatch(/\bcontains\(/);
    expect(expression.source).not.toMatch(/\bmatches\(/);
  });

  // Real user-agent strings, one per browser and system each pair exists on
  // (Safari ships only on Apple systems). The ordering traps are in the
  // strings themselves: Edge also says Chrome and Safari, Chrome says Safari,
  // an iPhone or iPad says "like Mac OS X", an Android phone says Linux.
  const UA_CASES: ReadonlyArray<readonly [string, string]> = [
    ['Chrome · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    ['Chrome · macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'],
    ['Chrome · Linux', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    ['Chrome · Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
    ['Chrome · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1'],
    ['Edge · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'],
    ['Edge · macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'],
    ['Edge · Linux', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'],
    ['Edge · Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0'],
    ['Edge · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/131.0.2903.70 Mobile/15E148 Safari/605.1.15'],
    ['Safari · macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'],
    ['Safari · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'],
    ['Safari · iOS', 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'],
    ['Firefox · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['Firefox · macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['Firefox · Linux', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['Firefox · Android', 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0'],
    ['Firefox · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15'],
  ];

  it.each(UA_CASES)('reads %s', (expected, ua) => {
    expect(deviceOf({ id: 'ses_1', user_agent: ua })).toBe(expected);
  });

  it.each([
    'curl/8.4.0',
    'okhttp/4.12.0',
    'PostmanRuntime/7.42.0',
    // A recognised browser on a system neither chain names reads raw too.
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    // Safari is named only on an Apple system.
    'Mozilla/5.0 (Linux; U; Android 4.4.2; en-us) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
  ])('an unrecognised client reads as its raw user agent: %s', (ua) => {
    expect(deviceOf({ id: 'ses_2', user_agent: ua })).toBe(ua);
  });

  it.each([null, '', '   '])('a session with no user agent (%j) reads empty', (ua) => {
    expect(deviceOf({ id: 'ses_3', user_agent: ua })).toBe('');
  });
});
