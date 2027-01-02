// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The settings page of an app package: it comes and goes with the package, and
 * a saved value that the declaration no longer admits counts as an admitted one.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SysSetting } from '@objectstack/platform-objects/system';
import { APP_SETTINGS_NAMESPACE_MAX_LENGTH, appSettingsNamespace, isAllowedAppNumber } from '@objectstack/spec/system';
import { followAppSettingsPages } from './app-settings-pages.js';
import { SettingsService } from './settings-service.js';

const ID = 'com.example.help';
const PAGE = appSettingsNamespace(ID);
const ORG = { tenantId: 'org_a' };
const toggle = { type: 'toggle', key: 'auto_close', label: 'Auto close', default: false };
const days = (limits: Record<string, unknown> = { min: 1, max: 90, step: 1 }) =>
  ({ type: 'number', key: 'auto_close_days', label: 'Days', default: 7, ...limits });
const page = (...specifiers: unknown[]) => ({ label: 'Help Desk', specifiers });
const pack = (settings: unknown, id = ID, more: Record<string, unknown> = {}) =>
  ({ id, name: id, version: '1.0.0', type: 'app', namespace: 'hd', ...(settings ? { settings } : {}), ...more });

describe('the settings page of an app package', () => {
  let engine: ObjectQL;
  let service: SettingsService;
  let stop: () => void;
  const env: Record<string, string> = {};
  const served = () => service.listManifests({}).map((m) => m.namespace);

  beforeEach(() => {
    for (const key of Object.keys(env)) delete env[key];
    engine = new ObjectQL();
    service = new SettingsService({ env });
    stop = followAppSettingsPages(engine.registry as any, service);
  });
  afterEach(async () => {
    stop();
    await engine.destroy().catch(() => {});
  });
  const counted = async (key = 'auto_close_days') => service.get(PAGE, key, ORG);

  it('serves the packages that are there already, and each that comes later', () => {
    engine.registerApp(pack(page(toggle), 'com.example.other', { namespace: 'ot' }) as any);
    const second = new SettingsService({ env });
    const end = followAppSettingsPages(engine.registry as any, second);
    expect(second.appSettingsOf('com.example.other')).toBeDefined();
    engine.registerApp(pack(page(toggle, days())) as any);
    expect(second.appSettingsOf(ID)?.specifiers).toHaveLength(2);
    end();
    expect(served()).toContain(PAGE);
    expect(service.getManifest(PAGE)).toMatchObject({ scope: 'tenant', readPermission: 'setup.access', writePermission: 'setup.write' });
  });

  it('takes the page away at a disable, an uninstall and an update without settings; the saved value counts again after', async () => {
    engine.registerApp(pack(page(toggle, days())) as any);
    await service.set(PAGE, 'auto_close_days', 21, ORG);
    engine.registry.disablePackage(ID);
    expect(served()).not.toContain(PAGE);
    engine.registry.enablePackage(ID);
    expect(await counted()).toMatchObject({ value: 21, source: 'tenant' });
    engine.registerApp(pack(undefined, ID, { version: '1.1.0' }) as any);
    expect(served()).not.toContain(PAGE);
    engine.registerApp(pack(page(toggle, days()), ID, { version: '1.2.0' }) as any);
    expect(served()).toContain(PAGE);
    engine.registry.uninstallPackage(ID);
    expect(served()).not.toContain(PAGE);
    engine.registerApp(pack(page(toggle, days())) as any);
    expect(await counted()).toMatchObject({ value: 21, source: 'tenant' });
  });

  it('puts the page back as it was when a later package of the same artifact is refused', () => {
    engine.registerApp(pack(page(toggle)) as any);
    expect(() => engine.registry.restoringOnRefusal(() => {
      engine.registerApp(pack(page(toggle, days()), ID, { version: '2.0.0' }) as any);
      engine.registerApp(pack(page(toggle), 'com.example.fresh', { namespace: 'fr' }) as any);
      expect(service.appSettingsOf(ID)?.specifiers).toHaveLength(2);
      throw new Error('a later package');
    })).toThrow('a later package');
    expect(service.appSettingsOf(ID)?.specifiers).toHaveLength(1);
    expect(service.appSettingsOf('com.example.fresh')).toBeUndefined();
  });

  it('refuses a package with a wrong declaration before anything of it registers', () => {
    for (const settings of [page(), page({ ...toggle, type: 'password' }), page(days({ max: 5 })), 'x', null]) {
      expect(() => engine.registerApp(pack(page(toggle), ID, { settings }) as any)).toThrow(expect.objectContaining({ code: 'INVALID_METADATA', status: 422 }));
    }
    expect(engine.registry.getPackage(ID)).toBeUndefined();
    expect(() => engine.registerApp(pack(page(toggle), 'com.example.help.custom') as any)).toThrow('customization package');
  });

  it('keeps the namespaces of app pages from every other registration', () => {
    for (const namespace of [PAGE, 'app_mine', 'APP_mine']) {
      expect(() => service.registerManifest({ namespace, label: 'x', specifiers: [] } as any)).toThrow('reserved');
    }
  });

  it('takes no other page than an app\'s out while the server runs', () => {
    service.registerManifest({ namespace: 'mail', label: 'Mail', specifiers: [] } as any);
    expect(() => service.unregisterManifest('mail')).toThrow('only the page of an app');
    expect(served()).toContain('mail');
  });

  describe('a saved value the declaration no longer admits', () => {
    const update = (setting: unknown) => engine.registerApp(pack(page(toggle, setting), ID, { version: '2.0.0' }) as any);
    beforeEach(async () => {
      engine.registerApp(pack(page(toggle, days())) as any);
      await service.set(PAGE, 'auto_close_days', 14, ORG);
    });

    it.each([
      ['a lower maximum', { default: 7, min: 1, max: 10 }, 10],
      ['a higher minimum', { default: 30, min: 20, max: 90 }, 20],
      ['a wider grid', { default: 1, min: 1, max: 90, step: 5 }, 16],
      ['halfway on the grid', { default: 4, min: 4, max: 90, step: 20 }, 4],
    ])('%s: counts as the nearest allowed one, and both are said', async (_name, limits, expected) => {
      update(days(limits));
      expect(await counted()).toMatchObject({ value: expected, source: 'tenant', outdatedValue: 14 });
      expect((await service.getNamespace(PAGE, ORG)).values.auto_close_days).toMatchObject({ value: expected, outdatedValue: 14 });
      expect(await service.readAppSettings({ packageId: ID, organizationId: 'org_a' })).toEqual({ auto_close: false, auto_close_days: expected });
    });

    it('another type: the default counts, until a new value is saved', async () => {
      update({ type: 'toggle', key: 'auto_close_days', label: 'Days', default: true });
      expect(await counted()).toMatchObject({ value: true, source: 'default', outdatedValue: 14 });
      await service.set(PAGE, 'auto_close', true, ORG);
      expect(await counted()).toMatchObject({ value: true, outdatedValue: 14 });
      await service.set(PAGE, 'auto_close_days', false, ORG);
      const now = await counted();
      expect(now).toMatchObject({ value: false, source: 'tenant' });
      expect(now).not.toHaveProperty('outdatedValue');
    });

    it('an admitted value carries no note, and the wider declaration brings the saved one back', async () => {
      expect(await counted()).not.toHaveProperty('outdatedValue');
      update(days({ max: 10 }));
      update(days());
      expect((await counted()).value).toBe(14);
    });
  });

  it('refuses to save a value of another type, or outside the limits', async () => {
    engine.registerApp(pack(page(toggle, days())) as any);
    await expect(service.set(PAGE, 'auto_close_days', '14', ORG)).rejects.toThrow('must be a number');
    await expect(service.set(PAGE, 'auto_close', 1, ORG)).rejects.toThrow('must be on or off');
    await expect(service.set(PAGE, 'auto_close_days', 91, ORG)).rejects.toThrow();
  });

  it('the save check and the rule for a saved value admit the same numbers', async () => {
    for (const limits of [{ min: 1, max: 90, step: 4 }, { max: 2, step: 0.1 }, { min: -1, max: 1, step: 0.3 }, { min: 0.5 }]) {
      engine.registerApp(pack(page({ ...days(), ...{ min: undefined, max: undefined, step: undefined }, ...limits, default: limits.min ?? 0 })) as any);
      for (const value of [-1, -0.7, -0.4, 0, 0.1, 0.3, 0.5, 0.7, 1, 1.05, 2, 2.1, 5, 7, 89, 90, 91]) {
        const saved = await service.set(PAGE, 'auto_close_days', value, ORG).then(() => true, () => false);
        expect([limits, value, saved]).toEqual([limits, value, isAllowedAppNumber(value, limits)]);
      }
    }
  });

  it('the longest namespace is what the column of the saved values holds', () => {
    expect(SysSetting.fields.namespace.maxLength).toBe(APP_SETTINGS_NAMESPACE_MAX_LENGTH);
  });

  it('a variable of the operator pins the value, when it is one the setting admits', async () => {
    const name = 'OS_APP_COM_EXAMPLE_HELP__AUTO_CLOSE_DAYS';
    engine.registerApp(pack(page(toggle, days())) as any);
    env[name] = '30';
    expect(await counted()).toMatchObject({ value: 30, source: 'env', locked: true });
    for (const wrong of ['soon', '400']) {
      env[name] = wrong;
      expect(await counted()).toMatchObject({ value: 7, source: 'default' });
    }
  });

  it('answers a package without a page, and a call without an organization behind a wall, with a refusal', async () => {
    await expect(service.readAppSettings({ packageId: 'com.example.none' })).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    const walled = new SettingsService({ env });
    walled.bindEngine({ find: async () => [] } as any, undefined, { tenancyPosture: () => 'isolated' });
    walled.serveAppSettings(ID, page(toggle) as any);
    await expect(walled.readAppSettings({ packageId: ID })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(await walled.readAppSettings({ packageId: ID, organizationId: 'org_a' })).toEqual({ auto_close: false });
  });
});
