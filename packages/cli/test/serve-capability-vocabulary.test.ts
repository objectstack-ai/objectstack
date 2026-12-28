import { describe, expect, it } from 'vitest';
import {
  PLATFORM_CAPABILITY_TOKENS,
  PLATFORM_CAPABILITY_PROVIDERS,
  PLATFORM_PLUGIN_WIRED_RUNTIMES,
} from '@objectstack/spec/kernel';
import { CAPABILITY_PROVIDERS } from '@objectstack/core';
import Serve from '../src/commands/serve.js';
// `serve.js` loads these inside function bodies. Paying the first load here keeps
// it out of a test's timeout (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/spec/migrations';

// framework#3265 — drift guard: the serve path's provider registries must stay
// inside the spec-owned platform capability vocabulary, so the standalone
// runtime and cloud's objectos-runtime keep resolving the SAME token set.

describe('serve capability registries vs spec vocabulary (#3265)', () => {
  it('every CAPABILITY_PROVIDERS token is in PLATFORM_CAPABILITY_TOKENS', () => {
    for (const token of Object.keys(CAPABILITY_PROVIDERS)) {
      expect(PLATFORM_CAPABILITY_TOKENS, `provider token '${token}' missing from spec vocabulary`).toContain(token);
    }
  });

  it('every CAPABILITY_TO_TIER token is in PLATFORM_CAPABILITY_TOKENS', () => {
    for (const token of Object.keys(Serve.CAPABILITY_TO_TIER)) {
      expect(PLATFORM_CAPABILITY_TOKENS, `tier token '${token}' missing from spec vocabulary`).toContain(token);
    }
  });

  it('registries use only canonical spellings — never the removed camelCase aliases (#3308)', () => {
    const legacy = ['aiStudio', 'aiSeat'];
    for (const token of [...Object.keys(CAPABILITY_PROVIDERS), ...Object.keys(Serve.CAPABILITY_TO_TIER)]) {
      expect(legacy).not.toContain(token);
    }
  });

  it('tier-gated and provider-backed tokens do not overlap (each token has ONE resolution path)', () => {
    const providerTokens = new Set(Object.keys(CAPABILITY_PROVIDERS));
    for (const tierToken of Object.keys(Serve.CAPABILITY_TO_TIER)) {
      expect(providerTokens.has(tierToken)).toBe(false);
    }
  });

  it('ALWAYS_ON_CAPABILITIES stays inside the vocabulary too', () => {
    for (const token of Serve.ALWAYS_ON_CAPABILITIES) {
      expect(PLATFORM_CAPABILITY_TOKENS).toContain(token);
    }
  });

  /**
   * #17676 ruling A' item 1, read through the array `serve` actually appends.
   *
   * `Serve.ALWAYS_ON_CAPABILITIES` is a re-export of the spec slate, so this is
   * a SURFACE pin rather than a second copy of the spec-side one: it asserts
   * the split survives the hop the CLI takes, and that hop is what decides
   * which tokens land in an app's `requires`. Whether an appended token then
   * MOUNTS anything is the next pin's question.
   */
  it("appends the package-registry persistence to every app, never the catalogue half (#17676 A')", () => {
    expect(Serve.ALWAYS_ON_CAPABILITIES).toContain('package-registry');
    // The other half of the ruling: browsing stays optional, so an app that
    // wants a store still declares it.
    expect(Serve.ALWAYS_ON_CAPABILITIES).not.toContain('marketplace');
    // …and the split ADDED a token rather than moving one out — both halves
    // stay resolvable spellings for `requires`.
    expect(PLATFORM_CAPABILITY_TOKENS).toContain('package-registry');
    expect(PLATFORM_CAPABILITY_TOKENS).toContain('marketplace');
  });

  /**
   * #19387 — the absence direction, which this file used to record in words
   * only.
   *
   * `serve` force-appends every slate token to an app's `requires`, and then
   * mounts a token through exactly one of two paths: a CAPABILITY_PROVIDERS
   * entry (the `requires` resolver) or a CAPABILITY_TO_TIER entry (the
   * dedicated tier blocks — the named list whose own docblock says why those
   * tokens carry no provider entry). A slate token on NEITHER path passes both
   * conjuncts of the resolver's no-provider branch — it was not declared by
   * the app, and it is inside the vocabulary — so it mounts nothing and says
   * nothing. That is how `package-registry` sat on the slate inert after the
   * #17676 A' carve-out landed its spec half.
   *
   * ⛔ So a slate entry with no mount goes red HERE, on the pull request that
   * adds it, rather than being noticed as a missing service after release.
   * The spec slate and this package ship in one fixed release group, so a
   * green pin covers every published pairing; the runtime branch is not given
   * a warning for a case this makes unreachable.
   */
  it('every always-on slate token has a serve mount — a provider entry or a tier (#19387)', () => {
    const providerTokens = new Set(Object.keys(CAPABILITY_PROVIDERS));
    const tierTokens = new Set(Object.keys(Serve.CAPABILITY_TO_TIER));
    // Non-vacuity: an empty slate would pass the filter below over nothing.
    expect(Serve.ALWAYS_ON_CAPABILITIES.length).toBeGreaterThan(0);
    const unmounted = Serve.ALWAYS_ON_CAPABILITIES.filter(
      (token) => !providerTokens.has(token) && !tierTokens.has(token),
    );
    expect(
      unmounted,
      'always-on tokens that `serve` force-appends to every app and then mounts NOTHING for — ' +
        'key each one in CAPABILITY_PROVIDERS at the provider PLATFORM_CAPABILITY_PROVIDERS declares',
    ).toEqual([]);
  });
});

// framework#3366 — the installable-provider registry must classify EVERY
// vocabulary token, and its `open`-edition entries must name the SAME package
// the serve resolver actually loads. Otherwise the preflight and boot could
// disagree about what provides a capability (or what edition it ships in).
describe('PLATFORM_CAPABILITY_PROVIDERS vs vocabulary + serve resolver (#3366)', () => {
  it('classifies every vocabulary token, and adds none outside it (1:1)', () => {
    const providerTokens = Object.keys(PLATFORM_CAPABILITY_PROVIDERS);
    for (const token of PLATFORM_CAPABILITY_TOKENS) {
      expect(providerTokens, `vocabulary token '${token}' has no provider entry`).toContain(token);
    }
    for (const token of providerTokens) {
      expect(PLATFORM_CAPABILITY_TOKENS, `provider token '${token}' missing from vocabulary`).toContain(token);
    }
  });

  it('open-edition service tokens name the SAME package as serve CAPABILITY_PROVIDERS', () => {
    for (const [token, spec] of Object.entries(CAPABILITY_PROVIDERS)) {
      const provider = PLATFORM_CAPABILITY_PROVIDERS[token];
      expect(provider, `serve provider '${token}' has no registry entry`).toBeTruthy();
      expect(provider.package, `package mismatch for '${token}'`).toBe(spec.pkg);
      expect(provider.edition, `serve-provided '${token}' must be an open-edition provider`).toBe('open');
    }
  });

  /**
   * The reverse direction of the pin above. `serve`'s resolver stays quiet on
   * a KNOWN token with no CAPABILITY_PROVIDERS row (it reads that as provided
   * elsewhere: a tier block, an enterprise plugin, cloud), so an open-edition
   * token that ships in the spec without a row here is accepted by
   * `defineStack`, classified installable by the `os build` preflight, and then
   * mounts nothing under `serve`, without a word. Every open-edition token is
   * therefore either a tier token (its own block) or keyed in
   * CAPABILITY_PROVIDERS, on the pull request that adds it.
   *
   * One token is accepted and mounts nothing by rule (ADR-0057, the open and
   * paid seam): `hierarchy-security`. `sharing`, which every start but
   * `--preset minimal` mounts, applies the record depths.
   */
  it('every open-edition token has a serve mount — a provider entry or a tier, never a silent drop', () => {
    const providerTokens = new Set(Object.keys(CAPABILITY_PROVIDERS));
    const tierTokens = new Set(Object.keys(Serve.CAPABILITY_TO_TIER));
    const open = Object.entries(PLATFORM_CAPABILITY_PROVIDERS).filter(([, p]) => p.edition === 'open').map(([t]) => t);
    // Non-vacuity: the open edition is most of the vocabulary.
    expect(open.length).toBeGreaterThan(10);
    expect(open).toContain('push');
    const unmounted = open.filter((token) => !providerTokens.has(token) && !tierTokens.has(token));
    // Exact, both ways: a new silent token is red, and so is a mount for this one.
    expect(
      unmounted,
      'open-edition tokens `serve` would accept and then mount nothing for — key each in CAPABILITY_PROVIDERS',
    ).toEqual(['hierarchy-security']);
    // What it names is mounted without it.
    expect(Serve.ALWAYS_ON_CAPABILITIES).toContain('sharing');
  });

  it('tier-gated tokens carry a provider entry; ai/ai-studio are cloud-only', () => {
    for (const token of Object.keys(Serve.CAPABILITY_TO_TIER)) {
      expect(PLATFORM_CAPABILITY_PROVIDERS[token], `tier token '${token}' has no provider entry`).toBeTruthy();
    }
    // The bug the issue targets: AI runtime went cloud-only, so under the open
    // edition there is no version to install.
    expect(PLATFORM_CAPABILITY_PROVIDERS.ai.edition).toBe('cloud');
    expect(PLATFORM_CAPABILITY_PROVIDERS['ai-studio'].edition).toBe('cloud');
  });
});

// #11263 — the companion roster for `plugins[]`-wired out-of-repo runtimes.
// The token-keyed map above structurally cannot hold `@objectstack/organizations`
// (it backs no `requires` token; `serve` loads it off the resolved tenancy
// posture), so its provenance row lives in PLATFORM_PLUGIN_WIRED_RUNTIMES.
// These pins keep the two rosters from diverging on the one fact they can both
// state, and keep the new one inside its own membership rule.
describe('PLATFORM_PLUGIN_WIRED_RUNTIMES vs providers + serve resolver (#11263)', () => {
  it('declares @objectstack/organizations — the runtime serve loads off tenancy posture — as enterprise', () => {
    const row = PLATFORM_PLUGIN_WIRED_RUNTIMES['@objectstack/organizations'];
    expect(row, 'the package serve prints an install remedy for must have a provenance row').toBeTruthy();
    expect(row.edition).toBe('enterprise');
  });

  // #11614 — the other half of the pin above, and the half that was missing.
  // That one reads the roster with a literal spelled HERE, so it proves the
  // roster has a row; it says nothing about the name `serve` actually resolves.
  // Until this pin, that name was a bare literal in serve.ts under no check at
  // all: rename the roster key, or mistype the literal, and both sides stay
  // green while boot reaches for a package that does not exist and the fatal
  // message tells operators to install it.
  it('the package name serve resolves IS a roster key — not a second, unchecked copy of it (#11614)', () => {
    expect(
      Object.keys(PLATFORM_PLUGIN_WIRED_RUNTIMES),
      `serve loads '${Serve.ORGANIZATIONS_RUNTIME_PKG}', which PLATFORM_PLUGIN_WIRED_RUNTIMES does not declare. ` +
        'The roster is the single source for whether an out-of-repo @objectstack/* package is real and where ' +
        'it ships from (#10921); a runtime that prints a package name at operators must name a row in it.',
    ).toContain(Serve.ORGANIZATIONS_RUNTIME_PKG);

    // Provenance, read through serve's own spelling rather than a literal: the
    // row this command's remedy text describes is the enterprise one.
    const row = PLATFORM_PLUGIN_WIRED_RUNTIMES[Serve.ORGANIZATIONS_RUNTIME_PKG];
    expect(row.edition, `edition drift for the runtime serve loads ('${Serve.ORGANIZATIONS_RUNTIME_PKG}')`).toBe(
      'enterprise',
    );
  });

  it('every enterprise-edition provider package has a roster row — enterprise means plugins[]-wired, by definition', () => {
    // CapabilityEdition's own definition: `enterprise` = "a separately-licensed
    // enterprise package the app installs and wires in via `plugins[]`". So an
    // enterprise provider row's package IS a plugins[]-wired out-of-repo
    // runtime and must be declared in the companion roster too. No token
    // carries the edition today, so this covers the next one on arrival.
    const enterprisePackages = Object.entries(PLATFORM_CAPABILITY_PROVIDERS)
      .filter(([, p]) => p.edition === 'enterprise' && p.package !== null)
      .map(([token, p]) => [token, p.package as string] as const);
    for (const [token, pkg] of enterprisePackages) {
      const row = PLATFORM_PLUGIN_WIRED_RUNTIMES[pkg];
      expect(row, `enterprise provider '${token}' names '${pkg}', which has no roster row`).toBeTruthy();
      expect(row.edition, `edition drift for '${pkg}' between the two rosters`).toBe('enterprise');
    }
  });

  it('when both rosters name one package, they agree on its edition', () => {
    // The generalized no-divergence pin, both editions covered: the only fact
    // the two rosters can state twice must be stated identically.
    for (const [pkg, row] of Object.entries(PLATFORM_PLUGIN_WIRED_RUNTIMES)) {
      for (const [token, p] of Object.entries(PLATFORM_CAPABILITY_PROVIDERS)) {
        if (p.package === pkg) {
          expect(p.edition, `'${token}' and the roster disagree on '${pkg}'`).toBe(row.edition);
        }
      }
    }
  });

  it('no roster package appears in serve CAPABILITY_PROVIDERS — plugins[]-wired is not requires-resolved by serve', () => {
    const servePackages = Object.values(CAPABILITY_PROVIDERS).map((s) => s.pkg);
    for (const pkg of Object.keys(PLATFORM_PLUGIN_WIRED_RUNTIMES)) {
      expect(servePackages, `'${pkg}' is loaded by serve's open-edition resolver — it belongs in the token-keyed map`).not.toContain(pkg);
    }
  });
});
