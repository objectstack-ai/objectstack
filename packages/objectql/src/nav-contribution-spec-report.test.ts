// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46064] A package that is installed already and contributes a menu entry the
 * current schema refuses still registers it, and the log says so once.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';

const contribution = (type: string) => ({ app: 'setup', items: [{ id: 'nav_x', type, label: 'X', ...(type === 'url' ? { url: '/x' } : {}) }] });

describe('[#46064] the registration reports an invalid navigation contribution', () => {
  afterEach(() => vi.restoreAllMocks());

  const registerWith = (...types: string[]) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const engine = new ObjectQL();
    engine.registry.logLevel = 'silent';
    engine.registerApp({
      id: 'com.example.menu', name: 'Menu', version: '1.0.0', type: 'app', navigationContributions: types.map(contribution),
    } as never);
    return { engine, lines: error.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('[metadata_spec_invalid] navigationContributions')) };
  };

  it('one line for the broken one, and both register', () => {
    const { engine, lines } = registerWith('url', 'hologram');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("navigationContributions[1] of package 'com.example.menu' to app/setup");
    expect(engine.registry.getAppNavContributions('setup')).toHaveLength(2);
  });

  it('a valid one is silent', () => {
    expect(registerWith('url').lines).toEqual([]);
  });
});
