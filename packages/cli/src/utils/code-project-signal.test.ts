// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41119 — which serve boots declare a code project, and that the
 * declaration lands under the service name the runtime config reads.
 */

import { describe, it, expect } from 'vitest';
import { CODE_PROJECT_SERVICE, isCodeProjectDeployment } from '@objectstack/cloud-connection';
import { codeProjectDeclaration, registerCodeProjectDeclaration } from './code-project-signal.js';

const CONFIG = '/work/app/objectstack.config.ts';

function kernel() {
  const services: Record<string, unknown> = {};
  return {
    services,
    registerService: (name: string, value: unknown) => { services[name] = value; },
    getService: <T>(name: string) => {
      if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
      return services[name] as T;
    },
  };
}

describe('codeProjectDeclaration (objectstack#41119)', () => {
  it('declares a boot the cwd config joins', () => {
    expect(codeProjectDeclaration({ configJoins: true, configPath: CONFIG, isRuntimeHostKernel: false }))
      .toEqual({ configPath: CONFIG });
  });

  it('declares nothing for a boot the config does not join (an artifact alone, an empty start, a reference)', () => {
    expect(codeProjectDeclaration({ configJoins: false, configPath: CONFIG, isRuntimeHostKernel: false })).toBeNull();
  });

  it('declares nothing on the cloud host kernel, even with its config joined', () => {
    expect(codeProjectDeclaration({ configJoins: true, configPath: CONFIG, isRuntimeHostKernel: true })).toBeNull();
  });
});

describe('registerCodeProjectDeclaration (objectstack#41119)', () => {
  it('registers under the name the runtime config observes', async () => {
    const k = kernel();
    expect(await registerCodeProjectDeclaration(k, { configJoins: true, configPath: CONFIG, isRuntimeHostKernel: false })).toBe(true);
    expect(k.services[CODE_PROJECT_SERVICE]).toEqual({ configPath: CONFIG });
    expect(isCodeProjectDeployment(k)).toBe(true);
  });

  it('registers nothing where the boot is not a code project', async () => {
    const k = kernel();
    expect(await registerCodeProjectDeclaration(k, { configJoins: false, configPath: CONFIG, isRuntimeHostKernel: false })).toBe(false);
    expect(Object.keys(k.services)).toEqual([]);
    expect(isCodeProjectDeployment(k)).toBe(false);
  });
});
