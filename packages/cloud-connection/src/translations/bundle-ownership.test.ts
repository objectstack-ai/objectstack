// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Bundle-ownership guard (ADR-0029 D8), the same as in every package that owns
// a translation bundle: the generated bundles carry exactly the objects the
// extract config (`scripts/i18n-extract.config.ts`) imports. An object left
// behind in a bundle dies on the next `os i18n extract`, its translations with
// it; an object missing from the config never gets any.
//
// The other direction (#44311): an object this package registers and the extract
// config leaves out reads in English in every language, and the bundle cannot
// show that, because it only lists what was extracted. So every object the
// package registers is either in the bundle or named in `NOT_TRANSLATED` with the
// reason nobody reads it. Studio's object pickers and the permission matrix list
// every registered object by its label, so "no page of its own" is no reason.

import { describe, it, expect, vi } from 'vitest';
import { enObjects } from './en.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
// The plugins reach `@objectstack/runtime` through a lazy `import()`; its first load is paid here.
import '@objectstack/runtime';
import { CloudConnectionPlugin } from '../cloud-connection-plugin.js';
import { MarketplaceInstallLocalPlugin } from '../marketplace-install-local-plugin.js';

// Objects the extract config (scripts/i18n-extract.config.ts) imports —
// keep the two lists in sync when adding/moving objects.
const OWNED_OBJECTS = new Set(['sys_cloud_binding_credential', 'sys_package_record', 'sys_unmanaged_copy']);

/** Objects this package registers that its bundles leave out, each with the reason. Empty today. */
const NOT_TRANSLATED: Readonly<Record<string, string>> = {};

/**
 * What the two plugins really register: `init()` run against a `manifest`
 * service that records. The credential object is registered only when several
 * replicas are declared over the Redis cluster driver.
 */
const REGISTERED: string[] = [];
const services: Record<string, unknown> = {
  manifest: { register: (m: { objects?: Array<{ name: string }> }) => REGISTERED.push(...(m.objects ?? []).map((o) => o.name)) },
  cluster: { driver: 'redis', nodeId: 'n1' },
};
const ctx = {
  getService: (name: string) => {
    if (!(name in services)) throw new Error(`no ${name}`);
    return services[name];
  },
  registerService: () => {},
  hook: () => {},
  trigger: async () => {},
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
} as never;
vi.stubEnv('OS_CLUSTER_REPLICAS', '2');
await new CloudConnectionPlugin({ singleEnvironment: true, controlPlaneUrl: 'off' }).init(ctx);
await new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off' }).init(ctx);
vi.unstubAllEnvs();

const LOCALES: ReadonlyArray<readonly [string, unknown]> = [
  ['ar', arObjects], ['de', deObjects], ['es-ES', esESObjects], ['fr', frObjects], ['ja-JP', jaJPObjects],
  ['ko', koObjects], ['pt-BR', ptBRObjects], ['ru', ruObjects], ['zh-CN', zhCNObjects], ['zh-Hant', zhHantObjects],
];

/** Every string leaf under a node, by its slash path. */
const leaves = (node: unknown, path = ''): Map<string, string> =>
  new Map(
    typeof node === 'string'
      ? [[path, node]]
      : Object.entries((node ?? {}) as Record<string, unknown>).flatMap(([k, v]) => [...leaves(v, path ? `${path}/${k}` : k)]),
  );

describe('objects translation bundle ownership (ADR-0029 D8)', () => {
  it('the en bundle carries exactly the objects the extract config owns', () => {
    expect(new Set(Object.keys(enObjects))).toEqual(OWNED_OBJECTS);
  });

  it('every object this package registers is translated, or named as left out with a reason', () => {
    const forgotten = REGISTERED.filter((o) => !(o in enObjects) && !(o in NOT_TRANSLATED));
    expect(
      forgotten,
      `objects with no translation entry in any language: ${forgotten.join(', ')} — ` +
        'add them to scripts/i18n-extract.config.ts and OWNED_OBJECTS, or to NOT_TRANSLATED with the reason nobody reads them.',
    ).toEqual([]);
  });

  it('the left-out list names only objects that exist and are not translated', () => {
    for (const [name, reason] of Object.entries(NOT_TRANSLATED)) {
      expect(REGISTERED, `${name} is no longer registered here — drop its row`).toContain(name);
      expect(name in enObjects, `${name} is translated — drop its row`).toBe(false);
      expect(reason.length, `${name} gives no reason`).toBeGreaterThan(40);
    }
  });
});

describe('sys_cloud_binding_credential reads in every translated locale', () => {
  const texts = (bundle: unknown) => leaves((bundle as Record<string, unknown>).sys_cloud_binding_credential);
  const en = texts(enObjects);
  // Words a language spells as English does, and nothing else, may match the source.
  const SAME: Readonly<Record<string, readonly string[]>> = { de: ['fields/slot/label'], 'pt-BR': ['fields/slot/label'] };

  it.each(LOCALES)('%s', (locale, bundle) => {
    const same = [...texts(bundle)].filter(([path, text]) => en.get(path) === text).map(([path]) => path);
    expect(same).toEqual(SAME[locale] ?? []);
  });
});

describe('sys_unmanaged_copy reads in every translated locale', () => {
  const texts = (bundle: unknown) => leaves((bundle as Record<string, unknown>).sys_unmanaged_copy);
  const en = texts(enObjects);
  // Words a language spells as English does, and nothing else, may match the source.
  const SAME: Readonly<Record<string, readonly string[]>> = {
    'es-ES': ['fields/base_id/label'], fr: ['fields/base_id/label'], 'pt-BR': ['fields/base_id/label'],
  };

  it.each(LOCALES)('%s', (locale, bundle) => {
    const same = [...texts(bundle)].filter(([path, text]) => en.get(path) === text).map(([path]) => path);
    expect(same).toEqual(SAME[locale] ?? []);
  });
});

describe('sys_package_record reads in every translated locale', () => {
  const texts = (bundle: unknown) => leaves((bundle as Record<string, unknown>).sys_package_record);
  const en = texts(enObjects);

  it.each(LOCALES)('%s', (_locale, bundle) => {
    expect([...texts(bundle)].filter(([path, text]) => en.get(path) === text).map(([path]) => path)).toEqual([]);
  });
});
