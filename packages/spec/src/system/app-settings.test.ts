// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  AppSettingsSchema,
  appSettingsFindings,
  appSettingsManifestOf,
  appSettingsNamespace,
  defineAppSettings,
  isAllowedAppNumber,
  nearestAllowedAppNumber,
} from './app-settings.zod';
import { SettingsManifestSchema } from './settings-manifest.zod';
import { PackageInstallManifestSchema } from '../api/package-api.zod';
import { composeStacks, defineStack } from '../stack.zod';

const toggle = { type: 'toggle', key: 'auto_close', label: 'Auto close', default: false } as const;
const days = { type: 'number', key: 'auto_close_days', label: 'Days', default: 7, min: 1, max: 90, step: 1 } as const;
const settings = { label: 'Help Desk', specifiers: [toggle, days] };
const messageOf = (input: unknown) => {
  const parsed = AppSettingsSchema.safeParse(input);
  return parsed.success ? '' : parsed.error.issues.map((issue) => issue.message).join('\n');
};
const withDays = (change: Record<string, unknown>) => ({ label: 'x', specifiers: [{ ...days, ...change }] });

describe('AppSettingsSchema', () => {
  it('takes switches and numbers and keeps their order', () => {
    expect(defineAppSettings(settings).specifiers.map((s) => s.key)).toEqual(['auto_close', 'auto_close_days']);
  });

  it.each([
    ['another type', { label: 'x', specifiers: [{ type: 'password', key: 'token', label: 'Token', default: '' }] }, 'a `toggle` or a `number`'],
    ['no default', { label: 'x', specifiers: [{ type: 'toggle', key: 'auto_close', label: 'x' }] }, 'boolean'],
    ['no settings', { label: 'x', specifiers: [] }, '1'],
    ['a key twice', { label: 'x', specifiers: [toggle, { ...toggle }] }, 'declared twice'],
    ['two underscores', { label: 'x', specifiers: [{ ...toggle, key: 'auto__close' }] }, 'joined by single underscores'],
    ['a namespace', { ...settings, namespace: 'mail' }, 'from the package id'],
    ['a scope', withDays({ scope: 'user' }), 'belongs to the organization'],
    ['encrypted', withDays({ encrypted: true }), 'cannot hold a secret'],
    ['a default below min', withDays({ default: 0 }), 'not a value that'],
    ['a default off the grid', withDays({ default: 2.5 }), 'not a value that'],
    ['min above max', withDays({ min: 100 }), 'must not be larger'],
  ])('refuses %s', (_name, input, words) => {
    expect(messageOf(input)).toContain(words);
  });
});

describe('the allowed numbers', () => {
  it.each([
    [0, { min: 1, max: 90 }, 1],
    [120, { min: 1, max: 90 }, 90],
    [120, { min: 1, max: 90, step: 7 }, 85],
    [7, { min: 0, max: 30, step: 5 }, 5],
    [8, { min: 0, max: 30, step: 5 }, 10],
    [5, { min: 0, max: 20, step: 10 }, 0],
    [-5, { step: 10 }, -10],
    [0.7, { min: 0, max: 1, step: 0.1 }, 0.7],
    [0.34, { min: 0, max: 1, step: 0.1 }, 0.3],
    [7, {}, 7],
    [1, { min: 1, max: 4, step: 10 }, 1],
  ])('%s in %o gives %s', (value, limits, expected) => {
    expect(nearestAllowedAppNumber(value, limits)).toBe(expected);
  });

  it('tells an allowed number from another', () => {
    expect(nearestAllowedAppNumber(2, { max: -1, min: undefined, step: 5 })).toBe(-5);
    expect(isAllowedAppNumber(2, { min: 5, max: 9 })).toBe(false);
    expect(isAllowedAppNumber(0.3, { min: 0, step: 0.1 })).toBe(true);
    expect(isAllowedAppNumber(0.35, { min: 0, step: 0.1 })).toBe(false);
  });
});

describe('the namespace', () => {
  it('is readable and keeps near ids apart', () => {
    expect(appSettingsNamespace('com.example.hot-service')).toBe('app_com_example_hot__service_');
    const ids = ['com.example.crm', 'com.example-crm', 'com.example', 'com.example.crm.days'];
    const variables = ids.flatMap((id) => ['crm_days', 'days', 'crm'].map((key) => `${appSettingsNamespace(id)}_${key}`));
    expect(new Set(variables).size).toBe(variables.length);
  });

  it('makes a settings manifest the platform accepts', () => {
    const manifest = appSettingsManifestOf('com.example.help', defineAppSettings(settings));
    expect(SettingsManifestSchema.safeParse(manifest).error?.issues).toBeUndefined();
    expect(manifest).toMatchObject({ scope: 'tenant', namespace: 'app_com_example_help_' });
  });
});

describe('where settings may stand', () => {
  const stack = (id: string) => () => defineStack({
    manifest: { id, name: 'x', version: '1.0.0', type: 'app', namespace: 'hd', engines: { platform: '>=19.2.0' }, settings },
  });

  it('builds on an app', () => {
    expect(stack('com.example.help')().manifest?.settings).toMatchObject({ label: 'Help Desk' });
  });

  it('refuses a customization package and an id that is too long', () => {
    expect(stack('com.example.help.custom')).toThrow('customization package cannot declare');
    expect(stack(`com.${'a'.repeat(56)}`)).toThrow('1 character(s) too long');
    expect(stack(`com.${'a'.repeat(55)}`)).not.toThrow();
    expect(appSettingsFindings('com.example.help.custom', settings)).toHaveLength(1);
    expect(appSettingsFindings('com.example.help.custom', undefined)).toEqual([]);
  });

  it('refuses an id outside the grammar for package ids', () => {
    for (const id of ['com.example.Help', 'com.example.help_desk', 'help']) {
      expect(appSettingsFindings(id, settings).map((f) => f.message), id)
        .toEqual(['The id of a package with `settings` must follow the grammar for package ids.']);
      expect(appSettingsFindings(id, undefined), id).toEqual([]);
    }
  });

  it('refuses an app that does not name the release it needs', () => {
    expect(() => defineStack({
      manifest: { id: 'com.example.help', name: 'x', version: '1.0.0', type: 'app', namespace: 'hd', settings },
    })).toThrow('engines.platform');
  });

  const app = (id: string, more: Record<string, unknown> = {}) =>
    ({ id, name: 'x', version: '1.0.0', type: 'app' as const, namespace: 'hd', engines: { platform: '>=19.2.0' }, ...more });

  it('refuses them in the manifest of a stack whose packages are what registers', () => {
    const build = (own: Record<string, unknown>, body: Record<string, unknown>) => () =>
      defineStack({ manifest: app('com.example.help', own), packages: [{ manifest: app('com.example.help', body) }] } as never);
    expect(build({ settings }, {})).toThrow('registers only those packages');
    expect(build({ settings }, { settings: { ...settings, label: 'Another' } })).toThrow('registers only those packages');
    expect(() => defineStack({ manifest: app('com.example.help', { settings }), packages: [] } as never)).toThrow('registers only those packages');
    expect(build({}, { settings })).not.toThrow();
    expect(build({ settings }, { settings })).not.toThrow();
  });

  it('refuses a composition that drops the manifest they stand in', () => {
    const help = defineStack({ manifest: app('com.example.help', { settings }) });
    const crm = defineStack({ manifest: { ...app('com.example.crm'), namespace: 'crm' } });
    expect(() => composeStacks([help, crm])).toThrow("'com.example.help' (stack #0) declares `manifest.settings`");
    const other = defineStack({ manifest: app('com.example.help', { settings: { ...settings, label: 'Another' } }) });
    expect(() => composeStacks([help, other])).toThrow('(stack #0) declares `manifest.settings`');
    expect(composeStacks([crm, help]).manifest?.settings).toMatchObject({ label: 'Help Desk' });
    expect(composeStacks([help, crm], { manifest: 'first' }).manifest?.settings).toMatchObject({ label: 'Help Desk' });
    expect(composeStacks([help, crm], { manifest: 'preserve' }).packages).toHaveLength(2);
  });

  it('refuses an app that permits an editable copy', () => {
    expect(() => defineStack({
      manifest: {
        id: 'com.example.help', name: 'x', version: '1.0.0', type: 'app', namespace: 'hd', engines: { platform: '>=19.2.0' }, settings,
        installModes: ['managed', 'unmanaged'],
      },
    })).toThrow('an editable copy has none');
  });

  it('refuses a package created through the install door', () => {
    const parsed = PackageInstallManifestSchema.safeParse({
      id: 'com.example.help', name: 'x', version: '1.0.0', type: 'app', settings,
    });
    expect(parsed.error?.issues[0]?.message).toContain('copied from an app');
  });
});
