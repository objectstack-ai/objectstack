import { describe, expect, it } from 'vitest';
import {
  PLATFORM_CAPABILITY_TOKENS,
  isKnownPlatformCapability,
  PLATFORM_CAPABILITY_PROVIDERS,
  PLATFORM_PLUGIN_WIRED_RUNTIMES,
  PLATFORM_ALWAYS_ON_CAPABILITIES,
  classifyRequiredCapability,
} from './platform-capabilities';
import { defineStack } from '../stack.zod';

// framework#3265 — one capability vocabulary across the standalone serve path
// and cloud's objectos-runtime loader, canonical spelling kebab-case. The
// deprecated `aiStudio`/`aiSeat` aliases were removed in #3308.

describe('PLATFORM_CAPABILITY_TOKENS', () => {
  it('is frozen and duplicate-free', () => {
    expect(Object.isFrozen(PLATFORM_CAPABILITY_TOKENS)).toBe(true);
    expect(new Set(PLATFORM_CAPABILITY_TOKENS).size).toBe(PLATFORM_CAPABILITY_TOKENS.length);
  });

  it('every token is canonical lower-case kebab-case', () => {
    for (const t of PLATFORM_CAPABILITY_TOKENS) {
      expect(t).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it('contains the tier-gated and headline service tokens', () => {
    for (const t of ['ai', 'ai-studio', 'automation', 'analytics', 'pinyin-search', 'hierarchy-security']) {
      expect(PLATFORM_CAPABILITY_TOKENS).toContain(t);
    }
  });

  it('contains no camelCase legacy spellings (aliases removed)', () => {
    for (const legacy of ['aiStudio', 'aiSeat']) {
      expect(PLATFORM_CAPABILITY_TOKENS).not.toContain(legacy);
    }
  });
});

describe('isKnownPlatformCapability', () => {
  it('accepts canonical tokens verbatim', () => {
    expect(isKnownPlatformCapability('ai-studio')).toBe(true);
    expect(isKnownPlatformCapability('ai-seat')).toBe(true);
    expect(isKnownPlatformCapability('governance')).toBe(true);
  });

  it('rejects the removed camelCase aliases and typos (no canonicalization)', () => {
    expect(isKnownPlatformCapability('aiStudio')).toBe(false);
    expect(isKnownPlatformCapability('aiSeat')).toBe(false);
    expect(isKnownPlatformCapability('automations')).toBe(false);
  });
});

// framework#3366 — the provider/edition registry + classifier behind the
// installable-provider preflight.
describe('PLATFORM_CAPABILITY_PROVIDERS', () => {
  it('is frozen and maps exactly the vocabulary tokens', () => {
    expect(Object.isFrozen(PLATFORM_CAPABILITY_PROVIDERS)).toBe(true);
    expect(new Set(Object.keys(PLATFORM_CAPABILITY_PROVIDERS))).toEqual(
      new Set(PLATFORM_CAPABILITY_TOKENS),
    );
  });

  it('every entry has a valid edition; cloud tiers may carry a null package', () => {
    for (const [token, p] of Object.entries(PLATFORM_CAPABILITY_PROVIDERS)) {
      expect(['open', 'enterprise', 'cloud'], `bad edition for '${token}'`).toContain(p.edition);
      if (p.package !== null) expect(p.package.startsWith('@')).toBe(true);
      // A packageless provider only makes sense for a cloud-runtime tier.
      if (p.package === null) expect(p.edition).toBe('cloud');
    }
  });
});

// #11263 — the companion roster for `plugins[]`-wired out-of-repo runtimes,
// which the token-keyed provider map structurally cannot describe (no
// `requires` token to key a row by). Shape invariants live here; the
// cross-registry drift pins (edition agreement with the token-keyed map, the
// serve-resolver exclusions) live in the CLI's
// `serve-capability-vocabulary.test.ts` beside the map's own 1:1 pins.
describe('PLATFORM_PLUGIN_WIRED_RUNTIMES — runtimes wired by plugins[], not by a token', () => {
  it('is frozen and non-empty', () => {
    expect(Object.isFrozen(PLATFORM_PLUGIN_WIRED_RUNTIMES)).toBe(true);
    expect(Object.keys(PLATFORM_PLUGIN_WIRED_RUNTIMES).length).toBeGreaterThan(0);
  });

  it('every key is an @objectstack/ npm package name — the key IS the package', () => {
    for (const pkg of Object.keys(PLATFORM_PLUGIN_WIRED_RUNTIMES)) {
      expect(pkg).toMatch(/^@objectstack\/[a-z0-9-]+$/);
    }
  });

  it('every row carries a non-empty provenance note — recording it is the roster’s whole job', () => {
    for (const [pkg, row] of Object.entries(PLATFORM_PLUGIN_WIRED_RUNTIMES)) {
      expect(row.note.trim().length, `empty note for '${pkg}'`).toBeGreaterThan(0);
      // The type already excludes 'open'; assert the runtime value too so a
      // cast or a JS caller cannot smuggle one in.
      expect(['enterprise', 'cloud'], `bad edition for '${pkg}'`).toContain(row.edition);
    }
  });

  it('keys are DISJOINT from the capability vocabulary — package names, never tokens', () => {
    // The single-list rule's load-bearing half: this roster must never grow a
    // second way to spell a `requires` token. A key that is also a vocabulary
    // token would be exactly the divergent second description the provider
    // map's header warns against.
    for (const pkg of Object.keys(PLATFORM_PLUGIN_WIRED_RUNTIMES)) {
      expect(PLATFORM_CAPABILITY_TOKENS).not.toContain(pkg);
    }
  });

  it('no roster package is an open-edition provider package — plugins[]-wired means not requires-resolved as open', () => {
    const openPackages = Object.values(PLATFORM_CAPABILITY_PROVIDERS)
      .filter((p) => p.edition === 'open')
      .map((p) => p.package);
    for (const pkg of Object.keys(PLATFORM_PLUGIN_WIRED_RUNTIMES)) {
      expect(openPackages).not.toContain(pkg);
    }
  });
});

describe('classifyRequiredCapability — preflight for an installable provider in this edition', () => {
  const allInstalled = () => true;
  const noneInstalled = () => false;

  it('installed provider ⇒ ok', () => {
    expect(classifyRequiredCapability('automation', allInstalled).status).toBe('ok');
    expect(classifyRequiredCapability('ai', allInstalled).status).toBe('ok');
  });

  it('absent open-edition provider ⇒ installable (add the dep)', () => {
    const c = classifyRequiredCapability('automation', noneInstalled);
    expect(c.status).toBe('installable');
    expect(c.provider?.package).toBe('@objectstack/service-automation');
  });

  it('absent cloud-only provider ⇒ unavailable (no version to install here)', () => {
    // The headline case: `ai` → @objectstack/service-ai, cloud-only.
    const c = classifyRequiredCapability('ai', noneInstalled);
    expect(c.status).toBe('unavailable');
    expect(c.provider?.edition).toBe('cloud');
  });

  it('a cloud tier with no package is unavailable even when "everything" resolves', () => {
    // `ai-seat`/`governance` have package:null — there is nothing to resolve, so
    // they can never be satisfied under the open edition.
    expect(classifyRequiredCapability('ai-seat', allInstalled).status).toBe('unavailable');
    expect(classifyRequiredCapability('governance', allInstalled).status).toBe('unavailable');
  });

  it('`hierarchy-security` names record sharing: an open row on the package that applies the depths', () => {
    expect(PLATFORM_CAPABILITY_PROVIDERS['hierarchy-security']).toEqual(PLATFORM_CAPABILITY_PROVIDERS.sharing);
    expect(classifyRequiredCapability('hierarchy-security', allInstalled).status).toBe('ok');
  });

  it('an unknown token ⇒ unknown (typo), never a provider miss', () => {
    expect(classifyRequiredCapability('automations', noneInstalled).status).toBe('unknown');
  });

  it('resolution is injected — the classifier itself performs no I/O', () => {
    const seen: string[] = [];
    classifyRequiredCapability('automation', (pkg) => { seen.push(pkg); return true; });
    expect(seen).toEqual(['@objectstack/service-automation']);
  });
});

/**
 * The foundational slate (cloud#925, #3786).
 *
 * It moved here from `Serve.ALWAYS_ON_CAPABILITIES` because two runtimes mount
 * it — `objectstack serve` and cloud's per-tenant objectos-runtime — and the
 * second kept a copy under a comment that only said hosts "mirror this list".
 * They had already diverged by three entries. These assertions are what makes
 * the single declaration trustworthy for both readers.
 */
describe('PLATFORM_ALWAYS_ON_CAPABILITIES', () => {
  /**
   * The always-on entries that OTHER always-on entries bind into during their
   * own `kernel:ready` phase. Mount order is what makes those bindings resolve,
   * so the boundary is a ROLE — never a count.
   *
   * A literal `slice(0, 6)` prefix assertion stood here, under a comment telling
   * the next author to grow the slate *after those six*. That instruction is
   * what produced #10250: the six bundled these four bind targets together with
   * two of their READERS (`email`, `storage`) and stopped one short of the third
   * — `sms`, at index 6 — which was then added exactly as instructed, outside
   * the pin, with its position relative to `settings` held by nothing at all.
   *
   * Adding a seventh entry to the count would have been the same defect moved
   * one position. Derived from what the pin is FOR, the rule covers whatever is
   * added tomorrow, wherever it goes.
   *
   * ⚠️ Scope of this pin: `packages/spec` sits below every plugin package, so
   * this file cannot import the plugin classes and therefore cannot verify that
   * `BIND_TARGETS` still lists the right services — it pins slate ORDER only.
   * `serve-settings-ordering.pin.test.ts` in `@objectstack/cli` is the half that
   * keeps the membership honest: it resolves the real plugin classes and proves
   * each shipped settings reader declares the ordering edge (ADR-0116/ADR-0049).
   * The two are complementary, not duplicates — neither subsumes the other.
   */
  const BIND_TARGETS = ['queue', 'job', 'cache', 'settings'] as const;

  const slateIndex = (token: string) => PLATFORM_ALWAYS_ON_CAPABILITIES.indexOf(token);

  /**
   * The rule itself, as one predicate: every entry that is not a bind target
   * must be mounted after all of them. Stated once so the pin below and its
   * positive control cannot drift apart.
   */
  const orderingViolations = (
    slate: readonly string[],
    targets: readonly string[] = BIND_TARGETS,
  ): string[] => {
    const at = (t: string) => slate.indexOf(t);
    const lastTarget = Math.max(...targets.map(at));
    return slate.filter((c) => !targets.includes(c) && at(c) < lastTarget);
  };

  it('is frozen, non-empty and free of duplicates', () => {
    expect(Object.isFrozen(PLATFORM_ALWAYS_ON_CAPABILITIES)).toBe(true);
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES.length).toBeGreaterThan(0);
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES).toHaveLength(
      new Set(PLATFORM_ALWAYS_ON_CAPABILITIES).size,
    );
  });

  it('mounts every bind target — the services other entries bind into at `kernel:ready`', () => {
    // The floor for the ordering rule below. A missing target would make that
    // rule constrain less without failing; with every target gone it would
    // constrain nothing at all, and still pass.
    for (const target of BIND_TARGETS) {
      expect(slateIndex(target), `${target} must be on the slate`).toBeGreaterThanOrEqual(0);
    }
  });

  it('mounts every other entry after ALL bind targets — derived, so tomorrow’s entry is covered on arrival', () => {
    // THE BOUNDARY, DERIVED. Not "the first six": the rule is that the services
    // other entries bind into during their own `kernel:ready` phase are mounted
    // first, and everything else grows after them. `sms`, `sharing`,
    // `messaging`, `analytics` — and an eleventh entry added tomorrow, wherever
    // it goes — are all covered by this the moment they are added.
    const tail = PLATFORM_ALWAYS_ON_CAPABILITIES.filter(
      (c) => !(BIND_TARGETS as readonly string[]).includes(c),
    );
    // Non-vacuity: the tail is what this case is about, so an empty one would
    // be a pass over nothing.
    expect(tail.length).toBeGreaterThan(0);
    expect(orderingViolations(PLATFORM_ALWAYS_ON_CAPABILITIES)).toEqual([]);
  });

  it('…and the rule is falsifiable — a hostile slate is named, not shrugged off', () => {
    // The positive control for the derivation above. The SAME predicate over a
    // slate with `settings` mounted last must name every entry that now
    // precedes it; a predicate that reported nothing here would report nothing
    // on a real regression either.
    expect(
      orderingViolations(['queue', 'job', 'cache', 'email', 'sms', 'storage', 'settings']),
    ).toEqual(['email', 'sms', 'storage']);

    // …and the class the retired `slice(0, 6)` pin structurally could not see.
    // That pin constrained indices 0-5 and nothing else, so a bind target
    // arriving anywhere past the prefix read as correct at a glance — the same
    // blind spot that left `sms` at index 6 held by nothing. Model it: today's
    // slate, unchanged, plus a NEW bind target appended. `slice(0, 6)` is
    // untouched and the old pin passes; this rule names all six readers now
    // mounted ahead of it.
    expect(
      orderingViolations(
        [...PLATFORM_ALWAYS_ON_CAPABILITIES, 'secrets'],
        [...BIND_TARGETS, 'secrets'],
      ),
    ).toEqual(['email', 'storage', 'sms', 'sharing', 'messaging', 'analytics', 'package-registry', 'print']);
  });

  it('every member is a real platform capability token', () => {
    // A slate entry outside the vocabulary could never be classified, and every
    // runtime mounting the slate would force-add a token nothing provides.
    const unknown = PLATFORM_ALWAYS_ON_CAPABILITIES.filter(
      (c) => !(PLATFORM_CAPABILITY_TOKENS as readonly string[]).includes(c),
    );
    expect(unknown).toEqual([]);
  });

  it('every member has a declared provider', () => {
    // The slate is force-mounted, so a member with no provider entry would be
    // added to every app's `requires` and then fail to resolve for all of them.
    const providerless = PLATFORM_ALWAYS_ON_CAPABILITIES.filter(
      (c) => !PLATFORM_CAPABILITY_PROVIDERS[c],
    );
    expect(providerless).toEqual([]);
  });

  it('is open-edition only — the floor must be mountable without a licence', () => {
    // A cloud/enterprise-edition entry in the FLOOR would make the open
    // distribution unable to satisfy its own defaults.
    const gated = PLATFORM_ALWAYS_ON_CAPABILITIES.filter(
      (c) => PLATFORM_CAPABILITY_PROVIDERS[c]?.edition !== 'open',
    );
    expect(gated).toEqual([]);
  });
});

/**
 * #17676 ruling A' item 1 (decision batch #125 item 2, maintainer verbatim
 * 「同意」): the package-registry PERSISTENCE — the `sys_packages` container and
 * the boot hydration that replays it — is carved out of `marketplace` into an
 * always-on core capability named for what it is; `marketplace` is left naming
 * only the optional catalogue / browsing half.
 *
 * BOTH halves are asserted here, because only the pair states the ruling. A
 * case that checked the new token alone would stay green on a slate that
 * force-mounted `marketplace` as well — which is the outcome the ruling refused
 * ("a token advertising a store that is not there"), and the reason the split
 * exists rather than a rename.
 */
describe("package-registry carve-out — its persistence is always-on core, split from `marketplace`", () => {
  it('is its own vocabulary token — the persistence is named, not spelled `marketplace`', () => {
    expect(PLATFORM_CAPABILITY_TOKENS).toContain('package-registry');
    expect(isKnownPlatformCapability('package-registry')).toBe(true);
    // The catalogue half keeps its token: this is a SPLIT, so the vocabulary
    // must carry two tokens afterwards, not one renamed one.
    expect(PLATFORM_CAPABILITY_TOKENS).toContain('marketplace');
  });

  it('has exactly ONE spelling — no second dialect for the same capability', () => {
    // The single-list rule this file already enforces against the removed
    // camelCase aliases, applied to the new token while its spelling is still
    // young: the near-misses a later author could reach for must stay unknown,
    // or `requires` grows two ways to ask for one service and the runtimes are
    // free to resolve different ones.
    for (const nearMiss of ['packages', 'package', 'sys-packages', 'package-store', 'packageRegistry']) {
      expect(PLATFORM_CAPABILITY_TOKENS, `'${nearMiss}' must not be a second spelling`).not.toContain(
        nearMiss,
      );
      expect(isKnownPlatformCapability(nearMiss)).toBe(false);
    }
  });

  it('is mounted ALWAYS, and the catalogue half is NOT — the ruling, both ways round', () => {
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES).toContain('package-registry');
    // Browsing stays optional: an app that wants a store still declares it.
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES).not.toContain('marketplace');
  });

  it('resolves through an open-edition provider — a floor entry must mount without a licence', () => {
    const provider = PLATFORM_CAPABILITY_PROVIDERS['package-registry'];
    expect(provider, 'the carved-out token needs its own provider row').toBeTruthy();
    expect(provider.edition).toBe('open');
    expect(provider.package).toBe('@objectstack/service-package');
  });

  it('classifies like any other open-edition service — never as a typo', () => {
    // The authoring-time half: `defineStack` rejects a token the vocabulary
    // does not carry, and the preflight reads the classifier. A carve-out that
    // added the slate entry without the provider row would surface HERE, as an
    // `unknown` on a token every app now force-declares.
    expect(classifyRequiredCapability('package-registry', () => true).status).toBe('ok');
    const absent = classifyRequiredCapability('package-registry', () => false);
    expect(absent.status).toBe('installable');
    expect(absent.provider?.package).toBe('@objectstack/service-package');
  });
});

// Mobile push — the `push` token is the door `requires: ['push']` opens for
// `PushServicePlugin`, built from the stack's `push` key. Its provider is an
// open-edition package the CLI depends on (the CLI's
// `serve-capability-vocabulary.test.ts` holds the serve resolver to the same
// package), and it is requested, never appended to every app: its default
// configuration is the not-yet-served relay, which the boot refuses.
describe('push — the mobile push capability', () => {
  it('is a vocabulary token, provided by @objectstack/service-push in the open edition', () => {
    expect(PLATFORM_CAPABILITY_TOKENS).toContain('push');
    expect(isKnownPlatformCapability('push')).toBe(true);
    expect(PLATFORM_CAPABILITY_PROVIDERS.push).toEqual({ package: '@objectstack/service-push', edition: 'open' });
  });

  it('is requested, never on the always-on slate', () => {
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES).not.toContain('push');
  });

  it('classifies as an installable open package when absent, and ok when installed', () => {
    expect(classifyRequiredCapability('push', () => false)).toMatchObject({
      status: 'installable',
      provider: { package: '@objectstack/service-push', edition: 'open' },
    });
    expect(classifyRequiredCapability('push', (pkg) => pkg === '@objectstack/service-push').status).toBe('ok');
  });
});

// Record context (ADR-0160 D5) — the `record-context` token is the door
// `requires: ['record-context']` opens for `RecordContextServicePlugin`, which
// serves `get_record_context` from the app's `aiContexts` packs. Its provider is
// an open-edition package the CLI and `@objectstack/verify` depend on (the CLI's
// `serve-capability-vocabulary.test.ts` holds the serve resolver to the same
// package). Requested, never appended to every app: exposing a read tool is the
// app's declaration, not a side effect of shipping packs.
describe('record-context — the context-pack service', () => {
  type Envelope = Error & { code?: string; status?: number; issues?: readonly string[] };
  const refusalOf = (requires: string[]): Envelope | null => {
    try {
      defineStack({ requires });
      return null;
    } catch (e) {
      return e as Envelope;
    }
  };

  it('is a vocabulary token, provided by @objectstack/service-record-context in the open edition', () => {
    expect(PLATFORM_CAPABILITY_TOKENS).toContain('record-context');
    expect(isKnownPlatformCapability('record-context')).toBe(true);
    expect(PLATFORM_CAPABILITY_PROVIDERS['record-context']).toEqual({
      package: '@objectstack/service-record-context',
      edition: 'open',
    });
  });

  it('is requested, never on the always-on slate', () => {
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES).not.toContain('record-context');
  });

  it('classifies as an installable open package when absent, and ok when installed', () => {
    expect(classifyRequiredCapability('record-context', () => false)).toMatchObject({
      status: 'installable',
      provider: { package: '@objectstack/service-record-context', edition: 'open' },
    });
    expect(
      classifyRequiredCapability('record-context', (pkg) => pkg === '@objectstack/service-record-context').status,
    ).toBe('ok');
  });

  it("defineStack accepts requires: ['record-context'] and passes it through untouched", () => {
    expect(refusalOf(['record-context'])).toBeNull();
    expect(defineStack({ requires: ['record-context'] }).requires).toEqual(['record-context']);
  });

  it.each([['record_context'], ['recordContext'], ['record-contexts'], ['context']])(
    'defineStack still refuses the near miss %s as an unknown capability',
    (token) => {
      const refused = refusalOf([token]);
      expect(refused).toBeInstanceOf(Error);
      expect(refused?.code).toBe('STACK_CAPABILITY_UNKNOWN');
      expect(refused?.status).toBe(422);
      expect(refused?.issues).toHaveLength(1);
    },
  );
});

// The cloud runtime loader resolves a closed set of tokens this repository
// installs nothing for. Each row has `governance`'s shape — `package: null`,
// `edition: 'cloud'`, a note — so the `os build` preflight classifies it
// unavailable rather than advising an install no registry can satisfy.
describe('the cloud-loader-only capability tokens', () => {
  const CLOUD_LOADER_TOKENS = ['ai-seat', 'governance', 'audit-compliance', 'access-policy-console'];

  it('are exactly the package-less rows', () => {
    const packageless = Object.entries(PLATFORM_CAPABILITY_PROVIDERS)
      .filter(([, p]) => p.package === null)
      .map(([t]) => t);
    expect(new Set(packageless)).toEqual(new Set(CLOUD_LOADER_TOKENS));
  });

  it.each(CLOUD_LOADER_TOKENS)('%s is in the vocabulary with a cloud row, no package and a note', (token) => {
    expect(isKnownPlatformCapability(token)).toBe(true);
    const row = PLATFORM_CAPABILITY_PROVIDERS[token];
    expect(row?.package).toBeNull();
    expect(row?.edition).toBe('cloud');
    expect(row?.note).toEqual(expect.any(String));
  });

  it('audit-compliance and access-policy-console are unavailable even when every package resolves', () => {
    const allInstalled = () => true;
    for (const token of ['audit-compliance', 'access-policy-console']) {
      const c = classifyRequiredCapability(token, allInstalled);
      expect(c.status, token).toBe('unavailable');
      expect(c.provider?.edition, token).toBe('cloud');
    }
  });

  it('their near-miss spellings are not in the vocabulary', () => {
    for (const miss of ['audit_compliance', 'auditCompliance', 'access-policy', 'access_policy_console']) {
      expect(isKnownPlatformCapability(miss), miss).toBe(false);
    }
  });
});

// The community edition prints out of the box: the print service is on the
// always-on slate, so every served boot mounts its door, and a deployment with
// no engine answers the door's own `503` instead of the transport's `404`.
describe('the `print` capability — always-on, open edition, no browser', () => {
  it('is a token with an open-edition row naming @objectstack/service-print', () => {
    expect(isKnownPlatformCapability('print')).toBe(true);
    expect(PLATFORM_CAPABILITY_PROVIDERS.print).toEqual({ package: '@objectstack/service-print', edition: 'open' });
    expect(classifyRequiredCapability('print', () => true).status).toBe('ok');
    expect(classifyRequiredCapability('print', () => false).status).toBe('installable');
  });

  it('is on the always-on slate, at its tail', () => {
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES).toContain('print');
    expect(PLATFORM_ALWAYS_ON_CAPABILITIES.at(-1)).toBe('print');
  });

  it('defineStack accepts `requires: [print]`; near misses stay refused', () => {
    expect(defineStack({ requires: ['print'] }).requires).toEqual(['print']);
    for (const miss of ['printing', 'Print', 'print-service']) {
      expect(isKnownPlatformCapability(miss), miss).toBe(false);
    }
  });
});
