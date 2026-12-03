import { describe, expect, it } from 'vitest';
import {
  CLOUD_TIER_PROVIDER_IDENTITIES,
  ENTERPRISE_ABSENCE_CONSEQUENCE,
  ENTERPRISE_ABSENCE_RUNTIME_NOTICE,
  enterpriseAbsenceConsequence,
  hostMountsCloudTierProvider,
  judgeDeclaredCapabilities,
  preflightDeclaredCapabilities,
  preflightProviderWiring,
  preflightRequiredCapabilities,
  renderCapabilityMessage,
  missingProviderMessage,
  makeProviderResolver,
} from '../src/utils/capability-preflight.js';
import { artifactPackages } from '../src/utils/artifact-packages.js';
import { composeStacks, defineStack } from '@objectstack/spec';
import {
  classifyRequiredCapability,
  PLATFORM_CAPABILITY_PROVIDERS,
  RETIRED_PLATFORM_CAPABILITY_GUIDANCE,
} from '@objectstack/spec/kernel';

// framework#3366 — the CLI-side resolution + message layer over the spec-owned
// classifier. Resolution is injected so the classification is deterministic.

describe('preflightRequiredCapabilities (#3366)', () => {
  const call = (requires: unknown[], isInstalled: (p: string) => boolean) =>
    preflightRequiredCapabilities({ requires, projectDir: '/tmp/nowhere', isInstalled });

  it('a fully-satisfied requires list yields no errors and no warnings', () => {
    const r = call(['automation', 'ui', 'auth'], () => true);
    expect(r.errors).toHaveLength(0);
    expect(r.warnings).toHaveLength(0);
  });

  it('a cloud-only provider is a FATAL error (no installable version here)', () => {
    const r = call(['ai'], () => false);
    expect(r.errors.map((c) => c.token)).toEqual(['ai']);
    expect(r.warnings).toHaveLength(0);
  });

  it('an absent open-edition provider is an advisory warning, not an error', () => {
    const r = call(['automation'], () => false);
    expect(r.errors).toHaveLength(0);
    expect(r.warnings.map((c) => c.token)).toEqual(['automation']);
  });

  it('an unknown token is an advisory warning (typo), never fatal', () => {
    const r = call(['automations'], () => true);
    expect(r.errors).toHaveLength(0);
    expect(r.warnings.map((c) => c.status)).toEqual(['unknown']);
  });

  it('a retired token keeps the unknown-token posture: advisory, never fatal', () => {
    const r = call(['reports'], () => true);
    expect(r.errors).toHaveLength(0);
    expect(r.warnings.map((c) => [c.token, c.status])).toEqual([['reports', 'unknown']]);
  });

  it('dedupes and ignores non-string entries', () => {
    const r = call(['ai', 'ai', 42, null, 'ai'], () => false);
    expect(r.errors).toHaveLength(1);
  });

  it('only classifies what is declared — an empty list is always clean', () => {
    expect(call([], () => false)).toEqual({ errors: [], warnings: [] });
  });
});

describe('renderCapabilityMessage (#3366)', () => {
  const msgFor = (token: string, isInstalled: (p: string) => boolean) =>
    renderCapabilityMessage(classifyRequiredCapability(token, isInstalled));

  it('cloud-only message names the package, the edition, and the cloud escape', () => {
    const m = msgFor('ai', () => false);
    expect(m).toContain('@objectstack/service-ai');
    expect(m).toContain('not available in the open edition');
    expect(m).toContain('cloud runtime');
  });

  it('a packageless cloud tier states it has no open-edition provider', () => {
    const m = msgFor('ai-seat', () => false);
    expect(m).toContain('no open-edition provider');
  });

  it('open-edition absent provider gives a `pnpm add` hint', () => {
    const m = msgFor('automation', () => false);
    expect(m).toContain('pnpm add @objectstack/service-automation');
  });

  it('enterprise provider hint names plugins[] wiring AND carries the edition boundary', () => {
    const m = msgFor('hierarchy-security', () => false);
    expect(m).toContain('Install @objectstack/security-enterprise');
    expect(m).toContain('plugins[]');
    // #10921 — this `pnpm add` names a package this repo does not build and that
    // is not publicly resolvable; it is followable only by a licensee. What keeps
    // it from reading as an ordinary open-edition install is the roster's edition
    // note, so assert the message carries that note VERBATIM instead of a literal
    // copied into this file — the note is spec-owned, and a copy here would let
    // the two drift apart with both still green. Strip the note from the roster
    // entry, or stop interpolating it, and this fails.
    const note = PLATFORM_CAPABILITY_PROVIDERS['hierarchy-security'].note;
    expect(note, 'the enterprise roster entry must carry an edition note').toBeTruthy();
    expect(m).toContain(note!);
  });

  it('unknown token reads as a typo hint', () => {
    expect(msgFor('automations', () => true)).toContain('not a known platform capability');
  });

  it('a RETIRED token renders its retirement prescription, never the typo hint', () => {
    // A `defineStack(x, { strict: false })` config reaches `os validate` /
    // `os build` without the `defineStack` vocabulary check (a plain-object
    // export no longer reaches them at all), so this renderer is the only text
    // an author at those doors sees for it. It must be the spec-owned prescription
    // verbatim — the same words `defineStack` refuses the token with.
    const c = classifyRequiredCapability('reports', () => true);
    expect(c.status).toBe('unknown');
    const prescription = RETIRED_PLATFORM_CAPABILITY_GUIDANCE.reports;
    expect(prescription, 'the retirement map must carry a `reports` row').toBeTruthy();
    const m = renderCapabilityMessage(c);
    expect(m).toBe(prescription);
    expect(m).not.toContain('check for a typo');
    // Control: an ordinary misspelling still gets the typo hint, and the
    // retired-map lookup is an own-property read (an inherited name such as
    // `constructor` is not a retired token).
    expect(msgFor('reportz', () => true)).toContain('check for a typo');
    expect(renderCapabilityMessage({ token: 'constructor', status: 'unknown' })).toContain('check for a typo');
  });
});

describe('preflightDeclaredCapabilities — every place a stack declares `requires` (#22189)', () => {
  const svcManifest = { id: 'com.example.cap.svc', name: 'svc', version: '1.0.0', type: 'module' as const, namespace: 'cap' };
  const appManifest = { id: 'com.example.cap.app', name: 'app', version: '1.0.0', type: 'app' as const, namespace: 'cap' };
  const object = (name: string) => ({
    name, label: name, sharingModel: 'private' as const,
    fields: { name: { name: 'name', type: 'text' as const, label: 'Name', required: true } },
  });
  const nothingInstalled = () => false;
  /** Called the way both doors call it: the top-level key, and `artifactPackages` over the stack. */
  const preflight = (stack: Record<string, unknown>) =>
    preflightDeclaredCapabilities({
      requires: stack.requires,
      packages: artifactPackages(stack),
      projectDir: '/tmp/nowhere',
      isInstalled: nothingInstalled,
    });
  /** Two `defineStack` packages under `composeStacks(…, { manifest: 'preserve' })`. */
  const twoPackages = (svcRequires: string[], appRequires: string[]) =>
    composeStacks([
      defineStack({ manifest: svcManifest, objects: [object('cap_note')], requires: svcRequires } as never),
      defineStack({ manifest: appManifest, objects: [object('cap_ticket')], requires: appRequires } as never),
    ], { manifest: 'preserve' }) as unknown as Record<string, unknown>;

  it('the fixture is the shape at issue: no top-level `requires`, one per package body', () => {
    const stack = twoPackages(['ai'], ['hierarchy-security']);
    expect(stack.requires).toBeUndefined();
    expect(artifactPackages(stack).map((p) => [p.id, p.body.requires])).toEqual([
      [svcManifest.id, ['ai']],
      [appManifest.id, ['hierarchy-security']],
    ]);
  });

  it('a two-package artifact: each finding names the package whose `requires` declared it', () => {
    const r = preflight(twoPackages(['ai'], ['hierarchy-security']));
    expect(r.errors.map((c) => [c.token, c.status, c.package])).toEqual([['ai', 'unavailable', svcManifest.id]]);
    expect(r.warnings.map((c) => [c.token, c.status, c.package])).toEqual([['hierarchy-security', 'installable', appManifest.id]]);
    expect(renderCapabilityMessage(r.errors[0])).toBe(
      `package '${svcManifest.id}' — ${renderCapabilityMessage(classifyRequiredCapability('ai', nothingInstalled))}`,
    );
  });

  it('the same token in two packages is reported once per package', () => {
    const r = preflight(twoPackages(['ai'], ['ai']));
    expect(r.errors.map((c) => c.package)).toEqual([svcManifest.id, appManifest.id]);
  });

  it('control: a top-level `requires` is read exactly as before, unattributed', () => {
    const stack = defineStack({ manifest: appManifest, objects: [object('cap_ticket')], requires: ['ai', 'hierarchy-security'] } as never) as unknown as Record<string, unknown>;
    const r = preflight(stack);
    const before = preflightRequiredCapabilities({ requires: ['ai', 'hierarchy-security'], projectDir: '/tmp/nowhere', isInstalled: nothingInstalled });
    expect(r).toEqual(before);
    expect(r.errors.every((c) => c.package === undefined)).toBe(true);
    expect(renderCapabilityMessage(r.errors[0])).toBe(renderCapabilityMessage(before.errors[0]));
  });

  it('a top-level `requires` wins over the bodies, as `resolveStackCollection` reads a collection', () => {
    // The additive shape: the top level already carries the union, so reading
    // the bodies as well would report every token twice.
    const r = preflightDeclaredCapabilities({
      requires: ['automation'],
      packages: [{ id: svcManifest.id, body: { requires: ['ai'] } }],
      projectDir: '/tmp/nowhere',
      isInstalled: nothingInstalled,
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((c) => [c.token, c.package])).toEqual([['automation', undefined]]);
  });
});

describe('missingProviderMessage — serve reads identically to the preflight (#3366)', () => {
  it('matches what the build preflight renders for the same absent token', () => {
    for (const token of ['ai', 'ai-studio', 'automation', 'hierarchy-security']) {
      // At the serve throw site the package is confirmed absent, so the preflight
      // classifies it against a `false` resolver — the two MUST produce the same
      // string, which is the whole point of the shared classifier.
      const fromServe = missingProviderMessage(token);
      const fromBuild = renderCapabilityMessage(classifyRequiredCapability(token, () => false));
      expect(fromServe).toBe(fromBuild);
    }
  });

  it('the `ai` boot message is edition-aware, not the old "add it to your dependencies"', () => {
    const m = missingProviderMessage('ai');
    expect(m).toContain('not available in the open edition');
    expect(m).not.toContain("add it to the app's dependencies");
  });
});

describe('makeProviderResolver — real on-disk resolution', () => {
  const isInstalled = makeProviderResolver('/tmp/nowhere');

  it('resolves a package the CLI actually depends on', () => {
    // `@objectstack/spec` is a hard CLI dependency, so it resolves from the CLI
    // module graph even though the host dir is bogus.
    expect(isInstalled('@objectstack/spec')).toBe(true);
  });

  it('reports a genuinely-absent package as not installed', () => {
    expect(isInstalled('@objectstack/service-ai')).toBe(false);
    expect(isInstalled('@objectstack/this-package-does-not-exist')).toBe(false);
  });
});

// ── Enterprise / cloud capability findings (validate, verify, serve) ───────
//
// Which tokens get a finding is the registry's edition tag, so the battery is
// DERIVED from `PLATFORM_CAPABILITY_PROVIDERS` and floored: a registry that
// lost its non-open rows would otherwise run zero cases and stay green.

const NON_OPEN_TOKENS = Object.entries(PLATFORM_CAPABILITY_PROVIDERS)
  .filter(([, p]) => p.edition !== 'open')
  .map(([token, p]) => ({ token, edition: p.edition, pkg: p.package }));

/** The provider package's module, as a loader hands it back: one exported plugin class. */
class FixtureProviderPlugin {
  name = 'fixture.enterprise-provider';
  async init() {}
}
class UnrelatedPlugin {
  name = 'fixture.unrelated';
  async init() {}
}
const providerModule = { FixtureProviderPlugin, someHelper: () => 1 };

describe('enterprise and cloud registry tokens — one case per token', () => {
  it('the battery is the registry, and it is not empty', () => {
    // Today: one `enterprise` row and six `cloud` rows. A floor, not a total.
    expect(NON_OPEN_TOKENS.filter((t) => t.edition === 'enterprise').length).toBeGreaterThanOrEqual(1);
    expect(NON_OPEN_TOKENS.filter((t) => t.edition === 'cloud').length).toBeGreaterThanOrEqual(6);
  });

  for (const { token, edition, pkg } of NON_OPEN_TOKENS) {
    it(`${token} (${edition}): no provider here ⇒ exactly one finding naming it`, async () => {
      const r = await judgeDeclaredCapabilities({
        requires: [token],
        packages: [],
        plugins: [],
        projectDir: '/tmp/nowhere',
        isInstalled: () => false,
        loadModule: async () => providerModule,
      });
      const all = [...r.errors, ...r.warnings];
      expect(all.map((a) => a.token)).toEqual([token]);
      // `os validate`'s verdict per edition, unchanged: a cloud token has no
      // version here at all (refused); an enterprise token is installable.
      if (edition === 'cloud') expect(r.errors.map((a) => a.token)).toEqual([token]);
      else expect(r.warnings.map((a) => a.token)).toEqual([token]);
      if (pkg) expect(all[0].message).toContain(pkg);
    });

    it(`${token} (${edition}): the provider present ⇒ no finding, unless no package can exist`, async () => {
      const r = await judgeDeclaredCapabilities({
        requires: [token],
        packages: [],
        plugins: [new FixtureProviderPlugin()],
        projectDir: '/tmp/nowhere',
        isInstalled: () => true,
        loadModule: async () => providerModule,
      });
      const all = [...r.errors, ...r.warnings];
      // A cloud tier with no package has no provider to be present: it is
      // still reported, the case `os validate` refuses.
      expect(all.map((a) => a.token)).toEqual(pkg === null ? [token] : []);
    });
  }
});

describe('preflightProviderWiring — an enterprise package that resolves is not yet a provider', () => {
  const ENTERPRISE = NON_OPEN_TOKENS.filter((t) => t.edition === 'enterprise');
  const wiring = (plugins: unknown, loadModule = async (_pkg: string): Promise<unknown> => providerModule) =>
    preflightProviderWiring({
      requires: ENTERPRISE.map((t) => t.token),
      packages: [],
      plugins,
      projectDir: '/tmp/nowhere',
      isInstalled: () => true,
      loadModule,
    });

  it('installed, `plugins[]` empty ⇒ one `unwired` finding per enterprise token', async () => {
    const found = await wiring([]);
    expect(found.map((c) => [c.token, c.wiring?.state])).toEqual(ENTERPRISE.map((t) => [t.token, 'unwired']));
  });

  it('installed, `plugins[]` holds only an unrelated plugin ⇒ still unwired', async () => {
    const found = await wiring([new UnrelatedPlugin()]);
    expect(found.map((c) => c.wiring?.state)).toEqual(ENTERPRISE.map(() => 'unwired'));
  });

  it('an instance of a class the package exports ⇒ wired, no finding', async () => {
    expect(await wiring([new UnrelatedPlugin(), new FixtureProviderPlugin()])).toEqual([]);
  });

  it('a string `plugins[]` entry naming the package ⇒ wired, and the package is never loaded', async () => {
    let loads = 0;
    const entries = ENTERPRISE.map((t) => t.pkg as string);
    const found = await wiring(entries, async () => {
      loads++;
      return providerModule;
    });
    expect(found).toEqual([]);
    expect(loads).toBe(0);
  });

  it('a package that resolves but cannot be loaded ⇒ `unloadable`, never read as wired', async () => {
    const found = await wiring([new FixtureProviderPlugin()], async () => {
      throw new Error('boom at import');
    });
    expect(found.map((c) => c.wiring)).toEqual(ENTERPRISE.map(() => ({ state: 'unloadable', error: 'boom at import' })));
    expect(renderCapabilityMessage(found[0])).toContain('boom at import');
  });

  it('a package that does not resolve is the resolution preflight\'s finding, not this one', async () => {
    const found = await preflightProviderWiring({
      requires: ENTERPRISE.map((t) => t.token),
      packages: [],
      plugins: [],
      projectDir: '/tmp/nowhere',
      isInstalled: () => false,
      loadModule: async () => providerModule,
    });
    expect(found).toEqual([]);
  });

  it('a per-package `requires` attributes the finding to that package', async () => {
    const token = ENTERPRISE[0].token;
    const found = await preflightProviderWiring({
      requires: undefined,
      packages: [{ id: 'com.example.one', body: { requires: [token] } }],
      plugins: [],
      projectDir: '/tmp/nowhere',
      isInstalled: () => true,
      loadModule: async () => providerModule,
    });
    expect(found.map((c) => [c.package, c.token])).toEqual([['com.example.one', token]]);
    expect(renderCapabilityMessage(found[0])).toMatch(/^package 'com\.example\.one' — /);
  });

  it('open and cloud tokens never reach the wiring check', async () => {
    const found = await preflightProviderWiring({
      requires: ['automation', ...NON_OPEN_TOKENS.filter((t) => t.edition === 'cloud').map((t) => t.token)],
      packages: [],
      plugins: [],
      projectDir: '/tmp/nowhere',
      isInstalled: () => true,
      loadModule: async () => providerModule,
    });
    expect(found).toEqual([]);
  });
});

describe('the enterprise consequence sentence', () => {
  it('every consequence row keys an enterprise-edition registry token', () => {
    for (const token of Object.keys(ENTERPRISE_ABSENCE_CONSEQUENCE)) {
      expect(PLATFORM_CAPABILITY_PROVIDERS[token]?.edition, token).toBe('enterprise');
    }
  });

  it('every runtime-notice row keys an enterprise-edition registry token', () => {
    for (const token of Object.keys(ENTERPRISE_ABSENCE_RUNTIME_NOTICE)) {
      expect(PLATFORM_CAPABILITY_PROVIDERS[token]?.edition, token).toBe('enterprise');
    }
  });

  it('hierarchy-security no longer claims silence: it names the warning the runtime logs', () => {
    const m = enterpriseAbsenceConsequence('hierarchy-security');
    expect(m).not.toContain('no log line says so');
    // The prefix plugin-sharing's HIERARCHY_RESOLVER_ABSENT_NOTICE opens with.
    expect(m).toContain('[sharing] hierarchy scope NOT widened');
  });

  it('CONTROL: a token whose runtime logs nothing still says so', () => {
    const m = enterpriseAbsenceConsequence('fixture-enterprise-token');
    expect(Object.prototype.hasOwnProperty.call(ENTERPRISE_ABSENCE_RUNTIME_NOTICE, 'fixture-enterprise-token')).toBe(false);
    expect(m).toContain('no log line says so');
    expect(m).not.toContain('[sharing]');
  });

  it('hierarchy-security names the owner-only fallback, absent and unwired alike', async () => {
    const absent = renderCapabilityMessage(classifyRequiredCapability('hierarchy-security', () => false));
    const [unwired] = await preflightProviderWiring({
      requires: ['hierarchy-security'],
      packages: [],
      plugins: [],
      projectDir: '/tmp/nowhere',
      isInstalled: () => true,
      loadModule: async () => providerModule,
    });
    for (const m of [absent, renderCapabilityMessage(unwired)]) {
      expect(m).toContain('owner-only');
      expect(m).toContain('enterprise edition');
      expect(m).toContain('plugins[]');
    }
  });
});

// An enterprise host mounts a packageless cloud token's provider in its own
// `plugins[]`; `os serve` must then not tell the operator to remove the token.
// The fixtures carry the provider's registered name and class name, as the
// host's instances do; nothing else about them is read.
class AiSeatPlugin {
  name = 'com.objectstack.security.ai-seat';
  async init() {}
}
class AiGovernancePlugin {
  name = 'com.objectstack.security.ai-governance';
  async init() {}
}

describe('hostMountsCloudTierProvider — a cloud-tier provider the host mounted itself', () => {
  it('every row keys a packageless cloud-edition registry token, and the measured two are there', () => {
    const keys = Object.keys(CLOUD_TIER_PROVIDER_IDENTITIES);
    expect(keys).toEqual(expect.arrayContaining(['ai-seat', 'governance']));
    for (const token of keys) {
      const row = PLATFORM_CAPABILITY_PROVIDERS[token];
      expect(row, token).toBeDefined();
      expect(row.edition, token).toBe('cloud');
      expect(row.package, token).toBeNull();
      expect(CLOUD_TIER_PROVIDER_IDENTITIES[token].length, token).toBeGreaterThan(0);
    }
  });

  it('the host mounted both providers ⇒ both tokens are provided', () => {
    const plugins = [new AiSeatPlugin(), new AiGovernancePlugin()];
    expect(hostMountsCloudTierProvider('ai-seat', plugins)).toBe(true);
    expect(hostMountsCloudTierProvider('governance', plugins)).toBe(true);
  });

  it('matched by the registered name alone, or by the class name alone', () => {
    expect(hostMountsCloudTierProvider('ai-seat', [{ name: 'com.objectstack.security.ai-seat' }])).toBe(true);
    class AiGovernancePluginRenamed extends AiGovernancePlugin {}
    expect(hostMountsCloudTierProvider('governance', [new AiGovernancePluginRenamed()])).toBe(true);
  });

  it('CONTROL: a token whose provider the host did not mount is still unprovided', () => {
    const plugins = [new AiSeatPlugin()];
    expect(hostMountsCloudTierProvider('governance', plugins)).toBe(false);
    expect(hostMountsCloudTierProvider('audit-compliance', plugins)).toBe(false);
    expect(hostMountsCloudTierProvider('ai-seat', [])).toBe(false);
    expect(hostMountsCloudTierProvider('ai-seat', undefined)).toBe(false);
  });

  it('CONTROL: identity is exact — a consumer named after the token provides nothing', () => {
    expect(hostMountsCloudTierProvider('governance', [{ name: 'com.objectstack.security.ai-governance-report' }])).toBe(false);
    expect(hostMountsCloudTierProvider('ai-seat', [{ name: 'ai-seat' }])).toBe(false);
  });

  it('CONTROL: a token with no row is never provided this way, whatever is mounted', () => {
    const plugins = [new AiSeatPlugin(), new AiGovernancePlugin()];
    for (const token of ['ai', 'ai-studio', 'hierarchy-security', 'automation']) {
      expect(hostMountsCloudTierProvider(token, plugins), token).toBe(false);
    }
  });
});
