// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40387, ruling 7520215027 (A)] `SchemaRegistry#onPackageInstalled`: the
 * registry's install announcement, which `ObjectQL.registerApp` (every install
 * door) makes once a package body has registered.
 *
 * Pinned here, against a real engine and its own registry:
 *   - once per registered body, a re-registration (an upgrade) included, with
 *     the body's items already in their slots and its manifest recorded;
 *   - never for a body refused before it registers, never after unsubscribe;
 *   - a throwing listener does not turn a completed install into a refused
 *     one: it is logged at `error`, and the next listener is still told.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';

const PKG = 'com.example.docsapp';
const bodyOf = (version: string) => ({
  id: PKG,
  namespace: 'docs_app',
  version,
  docs: [{ name: 'docs_app_guide', label: `guide ${version}`, content: '# guide' }],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('[#40387] SchemaRegistry#onPackageInstalled: the install announcement', () => {
  it('tells a listener once per registered body, with the body in its slots, an upgrade included', () => {
    const engine = new ObjectQL();
    const told: Array<[string, unknown, boolean]> = [];
    engine.registry.onPackageInstalled((id) => {
      const doc = engine.registry.getItem<{ label?: string }>('doc', 'docs_app_guide');
      told.push([id, doc?.label, (engine as unknown as { manifests: Map<string, unknown> }).manifests.has(id)]);
    });

    engine.registerApp(bodyOf('1.0.0') as any);
    engine.registerApp(bodyOf('2.0.0') as any);

    expect(told).toEqual([[PKG, 'guide 1.0.0', true], [PKG, 'guide 2.0.0', true]]);
  });

  it('is silent for a body refused before it registers, and after the unsubscribe', () => {
    const engine = new ObjectQL();
    const listener = vi.fn();
    const unsubscribe = engine.registry.onPackageInstalled(listener);

    expect(() => engine.registerApp(bodyOf('1.0.0') as any, undefined, 'authored' as any)).toThrow(TypeError);
    expect(listener).not.toHaveBeenCalled();

    unsubscribe();
    engine.registerApp(bodyOf('1.0.0') as any);
    expect(listener).not.toHaveBeenCalled();
    expect(engine.registry.getPackage(PKG)).toBeDefined();
  });

  it('a throwing listener leaves the install completed, is logged at error, and the next listener is still told', () => {
    const engine = new ObjectQL();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const after = vi.fn();
    engine.registry.onPackageInstalled(() => { throw new Error('listener exploded'); });
    engine.registry.onPackageInstalled(after);

    expect(() => engine.registerApp(bodyOf('1.0.0') as any)).not.toThrow();

    expect(engine.registry.getPackage(PKG)).toBeDefined();
    expect(after).toHaveBeenCalledWith(PKG);
    expect(error.mock.calls.some(([line]) => String(line).includes(`package "${PKG}" was installed`) && String(line).includes('listener exploded'))).toBe(true);
  });
});

/**
 * [#40496] `SchemaRegistry#onPackageDisabled`: the registry's disable
 * announcement, the mirror of `onPackageEnabled`. A disabled package holds no
 * name (ADR-0150 D3), so state derived from which packages hold a name is
 * brought current at the disable.
 */
describe('[#40496] SchemaRegistry#onPackageDisabled: the disable announcement', () => {
  it('tells a listener once per enabled package switched off, after the switch, never for one already disabled, and not after the unsubscribe', () => {
    const engine = new ObjectQL();
    engine.registerApp(bodyOf('1.0.0') as any);
    const told: Array<[string, boolean, string[]]> = [];
    const unsubscribe = engine.registry.onPackageDisabled((id) => {
      told.push([id, engine.registry.isPackageDisabled(id), engine.registry.packageScopedHoldersOf('doc', 'docs_app_guide')]);
    });

    engine.registry.disablePackage(PKG);
    engine.registry.disablePackage(PKG);
    expect(told, 'once, with the package already off and holding no name').toEqual([[PKG, true, []]]);

    engine.registry.disablePackage('com.example.not_installed');
    expect(told, 'no package, no announcement').toHaveLength(1);

    engine.registry.enablePackage(PKG);
    unsubscribe();
    engine.registry.disablePackage(PKG);
    expect(told, 'after the unsubscribe').toHaveLength(1);
  });

  it('a throwing listener leaves the disable completed, is logged at error, and the next listener is still told', () => {
    const engine = new ObjectQL();
    engine.registerApp(bodyOf('1.0.0') as any);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const after = vi.fn();
    engine.registry.onPackageDisabled(() => { throw new Error('listener exploded'); });
    engine.registry.onPackageDisabled(after);

    expect(() => engine.registry.disablePackage(PKG)).not.toThrow();

    expect(engine.registry.isPackageDisabled(PKG)).toBe(true);
    expect(after).toHaveBeenCalledWith(PKG);
    expect(error.mock.calls.some(([line]) => String(line).includes(`package "${PKG}" was disabled`) && String(line).includes('listener exploded'))).toBe(true);
  });
});
