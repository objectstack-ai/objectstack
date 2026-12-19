// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, D4.7, D5] The object extension's `sharingModel` is applied
 * by ROLE at the registry fold (`applyCustomSharingModel`): only the object's
 * paired `.custom` package's value is served, never by priority (R9).
 *
 * Over the real `ObjectQL` engine's `registerApp` (the manifest door, so the
 * carry through `objectExtensionContribution` is read too) and the registry's
 * own `registerObjectExtension` (the verb a stored row registers through).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';

const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const OTHER_CUSTOM = 'com.example.other.custom';
const VENDOR = 'com.example.addon';
const OPPORTUNITY = 'crm_opportunity';

const baseManifest = {
  id: BASE, name: 'crm', version: '4.0.0', type: 'app', namespace: 'crm',
  objects: [
    { name: OPPORTUNITY, label: 'Opportunity', sharingModel: 'public_read_write', fields: { name: { name: 'name', type: 'text' } } },
    {
      name: 'crm_opportunity_line_item', label: 'Line Item', sharingModel: 'controlled_by_parent',
      fields: { opportunity: { name: 'opportunity', type: 'master_detail', reference: OPPORTUNITY, required: true } },
    },
    { name: 'crm_region', label: 'Region', ownership: 'org', sharingModel: 'public_read_write', fields: { name: { name: 'name', type: 'text' } } },
    { name: 'crm_audit_entry', label: 'Audit', isSystem: true, fields: { name: { name: 'name', type: 'text' } } },
  ],
};

const app = (id: string, objectExtensions: unknown[], extra: Record<string, unknown> = {}) => ({
  id, name: id.replace(/\W/g, '_'), version: '1.0.0', type: 'app', namespace: id.replace(/\W/g, '_'),
  dependencies: { [BASE]: '^4' }, objectExtensions, ...extra,
});

function boot(...apps: unknown[]) {
  const engine = new ObjectQL();
  (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
  engine.registerApp(baseManifest as never);
  for (const a of apps) engine.registerApp(a as never);
  const served = (name = OPPORTUNITY) => (engine.registry.getObject(name) as { sharingModel?: unknown } | undefined)?.sharingModel;
  return { engine, registry: engine.registry, served };
}

let warn: ReturnType<typeof vi.spyOn>;
const warned = (): string[] => (warn.mock.calls as unknown[][]).map((c) => String(c[0]));
afterEach(() => warn?.mockRestore());
const spyWarn = () => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); };

describe('[ADR-0168 D3.1] the pair\'s sharingModel is served, by role', () => {
  it('the pair\'s value wins over the app\'s, tighter', () => {
    spyWarn();
    const { served } = boot(app(PAIR, [{ extend: OPPORTUNITY, sharingModel: 'private' }]));
    expect(served()).toBe('private');
  });

  it('…and wider (never compared with the app\'s)', () => {
    spyWarn();
    const engine = new ObjectQL();
    engine.registerApp({ ...baseManifest, objects: [{ ...baseManifest.objects[0], sharingModel: 'private' }] } as never);
    engine.registerApp(app(PAIR, [{ extend: OPPORTUNITY, sharingModel: 'public_read' }]) as never);
    expect((engine.registry.getObject(OPPORTUNITY) as any).sharingModel).toBe('public_read');
  });

  it('acceptance 3 / R9: a package that is not a `.custom` one is skipped and named, whatever its priority', () => {
    spyWarn();
    const { served } = boot(app(VENDOR, [{ extend: OPPORTUNITY, sharingModel: 'private', priority: 999 }]));
    expect(served()).toBe('public_read_write');
    expect(warned().some((m) => m.includes(`from package "${VENDOR}"`) && m.includes('`sharingModel`, which is not applied'))).toBe(true);
  });

  it('a `.custom` package that is not the object\'s pair is skipped and named, alone or beside the pair', () => {
    spyWarn();
    const alone = boot(app(OTHER_CUSTOM, [{ extend: OPPORTUNITY, sharingModel: 'private' }]));
    expect(alone.served()).toBe('public_read_write');
    expect(warned().some((m) => m.includes(OTHER_CUSTOM) && m.includes(`(that is "${PAIR}")`))).toBe(true);

    const beside = boot(
      app(PAIR, [{ extend: OPPORTUNITY, sharingModel: 'public_read' }]),
      app(OTHER_CUSTOM, [{ extend: OPPORTUNITY, sharingModel: 'private', priority: 999 }]),
    );
    expect(beside.served()).toBe('public_read');
  });

  it('acceptance 4: a disabled pair is left out of the fold, and the app\'s value is served until it is enabled', () => {
    spyWarn();
    const { registry, served } = boot(app(PAIR, [{ extend: OPPORTUNITY, sharingModel: 'private' }]));
    expect(served()).toBe('private');
    registry.disablePackage(PAIR);
    expect(served()).toBe('public_read_write');
    registry.enablePackage(PAIR);
    expect(served()).toBe('private');
  });
});

describe('[ADR-0168 D4.7] an unreadable difference of the pair serves the object private', () => {
  it('a stored value that is none of the three closes the object and is named; deleting it serves the app\'s again', () => {
    spyWarn();
    const { registry, served } = boot(app(PAIR, []));
    registry.registerObjectExtension({ extend: OPPORTUNITY, sharingModel: 'public_everything', _provenance: 'org' } as never, PAIR);
    expect(served()).toBe('private');
    expect(warned().some((m) => m.includes('"public_everything"') && m.includes('served `private`'))).toBe(true);
    registry.withdrawObjectExtension(OPPORTUNITY, PAIR);
    expect(served()).toBe('public_read_write');
  });

  it('…but a non-pair writer\'s unreadable value is skipped, never closing the object', () => {
    spyWarn();
    const { registry, served } = boot(app(VENDOR, []));
    registry.registerObjectExtension({ extend: OPPORTUNITY, sharingModel: 42 } as never, VENDOR);
    expect(served()).toBe('public_read_write');
  });
});

describe('[ADR-0168 D5 rows 2–4] an object that takes no adjustment is served as declared, whatever the pair holds', () => {
  it.each([
    ['crm_opportunity_line_item', 'controlled_by_parent', 'controlled_by_parent'],
    ['crm_region', 'public_read_write', 'no owner field'],
    ['crm_audit_entry', undefined, 'platform object'],
  ])('%s', (object, declared, named) => {
    spyWarn();
    const { registry, served } = boot(app(PAIR, []));
    registry.registerObjectExtension({ extend: object, sharingModel: 'private' } as never, PAIR);
    expect(served(object)).toBe(declared);
    registry.withdrawObjectExtension(object, PAIR);
    registry.registerObjectExtension({ extend: object, sharingModel: 'garbage' } as never, PAIR);
    expect(served(object)).toBe(declared);
    expect(warned().some((m) => m.includes(object) && m.includes(named))).toBe(true);
  });
});
