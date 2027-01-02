// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ManifestSchema` refuses unknown keys — the #8687 door one level down.
 *
 * ## The measurement this file inverts
 *
 * Measured on `origin/main` (17.2.0, from `src` and through the built `dist`,
 * identical): an unknown key inside `manifest:` parsed green and was silently
 * DROPPED at every door that reaches this schema — the stack `manifest:`
 * member (`defineStack` / `os validate` / `os compile`), `devPlugins[]`, the
 * artifact `packages[]` entry (authoring and assembled), `os plugin build`,
 * the `InstalledPackage` row schema and the package request shapes that embed
 * it. A transposed `namesapce` therefore left `manifest.namespace`
 * `undefined` with exit 0, and that key decides every object's table name,
 * REST path and the install-time namespace gate. One level further down the
 * same held for `contributes.kind` (for `kinds`), `contributes.kinds[].glob`
 * and `engines.protocl` (for `protocol`, which switched the load-time
 * protocol handshake off in silence).
 *
 * ## Rejection-pin convention (the standing minimum)
 *
 * Each rejection asserts the Zod issue's **`code` and `path`** and the
 * offending key via `keys`. `status` is the publish door's uniform wrap — the
 * ADR-0112 envelope is applied where a parse failure crosses the HTTP
 * boundary, not minted per-schema — so at this layer it is the family
 * convention rather than an assertion (the `stack-top-level-strict.test.ts`
 * precedent).
 *
 * ## What is deliberately NOT here
 *
 * The retired keys' prescriptions are pinned by their own retirement files
 * (`manifest.test.ts`, `plugin-loading-retirement.test.ts`); this file pins
 * only that closing the surface did not change them — a tombstone still
 * answers with its prescription, and a typo is never pointed at one.
 */

import { describe, it, expect } from 'vitest';

import { ManifestSchema, PluginEnginesSchema } from './manifest.zod';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_MAJOR } from './protocol-version';
import { ArtifactPackageSchema, defineStack, ObjectStackDefinitionSchema } from '../stack.zod';
import { formatZodError } from '../shared/error-map.zod';

/** A legal manifest, the shape every scaffold and example stamps. */
const legal = () => ({
  id: 'com.example.probe',
  namespace: 'probe',
  version: '1.0.0',
  type: 'app' as const,
  name: 'Probe',
  description: 'A legal manifest',
  engines: { protocol: '^17' },
});

const unrecognized = (result: ReturnType<typeof ManifestSchema.safeParse>) => {
  if (result.success) return undefined;
  return result.error.issues.find((i) => i.code === 'unrecognized_keys') as
    | (typeof result.error.issues[number] & { keys: string[] })
    | undefined;
};

describe("unknown keys inside `manifest:` are refused at parse (the silent-drop measurement, inverted)", () => {
  it('a transposed `namesapce` is a named refusal carrying the rename — not an undefined namespace', () => {
    // The card's own measurement: parse success, key dropped, namespace undefined.
    const { namespace: _omitted, ...withoutNamespace } = legal();
    const result = ManifestSchema.safeParse({ ...withoutNamespace, namesapce: 'probe' });

    expect(result.success, 'the typo must refuse at parse').toBe(false);
    const issue = unrecognized(result);
    expect(issue, 'the refusal is an unrecognized_keys issue').toBeDefined();
    expect(issue!.code).toBe('unrecognized_keys');
    // Raised at the manifest root — the block the author wrote.
    expect(issue!.path).toEqual([]);
    expect(issue!.keys).toEqual(['namesapce']);
    expect(issue!.message).toContain('Unrecognized key(s) on this package manifest: `namesapce`');
    // The near-miss guidance rides the refusal itself (the #8687 shape).
    expect(issue!.message).toContain('Did you mean `namesapce` → `namespace`?');
  });

  it('an arbitrary unknown key is refused, naming the surface and where the legal keys live', () => {
    const result = ManifestSchema.safeParse({ ...legal(), zzzBogusManifestKey: 1 });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.path).toEqual([]);
    expect(issue.keys).toEqual(['zzzBogusManifestKey']);
    expect(issue.message).toContain('this package manifest');
    expect(issue.message).toContain('ManifestSchema');
    // Nothing within edit distance — no invented rename.
    expect(issue.message).not.toContain('Did you mean');
  });

  it('positive control: the same manifest without the stray key parses green, byte-for-byte on the declared keys', () => {
    const result = ManifestSchema.safeParse(legal());
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject(legal());
  });

  it('answers the retired CLI advisory axis `specVersion` with the wrong-layer pointer, not a rename', () => {
    // `os doctor` / `os lint` used to read `manifest.specVersion`; the axis is
    // `engines.protocol` now and the key was dropped in silence until this close.
    const result = ManifestSchema.safeParse({ ...legal(), specVersion: '^12.0.0' });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.keys).toEqual(['specVersion']);
    expect(issue.message).toContain('engines.protocol');
    // The range it prescribes is the one the handshake admits: the current
    // protocol major, never the previous one the handshake refuses.
    expect(issue.message).toContain(`protocol: '^${PROTOCOL_MAJOR}'`);
    expect(issue.message).not.toContain(`protocol: '^${PROTOCOL_MAJOR - 1}'`);
    expect(issue.message).not.toContain('Did you mean');
    // The surface it points at for the OTHER meaning is a file that exists:
    // the marketplace template manifest, since the cloud subpath retired.
    expect(issue.message).toContain('`marketplace/template-manifest.zod.ts`');
    expect(issue.message).not.toContain('cloud/template-manifest');
    expect(existsSync(fileURLToPath(new URL('../marketplace/template-manifest.zod.ts', import.meta.url)))).toBe(true);
  });
});

describe('the refusal reaches every door the measurement listed', () => {
  const typo = () => {
    const { namespace: _omitted, ...rest } = legal();
    return { ...rest, namesapce: 'probe' };
  };

  it('through the stack `manifest:` member (`defineStack` / `os validate` / `os compile`)', () => {
    const result = ObjectStackDefinitionSchema.safeParse({ manifest: typo() });
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find((i) => i.code === 'unrecognized_keys') as
      | { path: (string | number)[]; keys: string[] }
      | undefined;
    expect(issue).toBeDefined();
    expect(issue!.path).toEqual(['manifest']);
    expect(issue!.keys).toEqual(['namesapce']);
  });

  it('through the assembled artifact `packages[]` entry — the load gate inherits the door via `.extend()`', () => {
    const body = {
      ...typo(),
      objects: [{ name: 'probe_account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } }],
    };
    const result = ArtifactPackageSchema.safeParse({ manifest: body });
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find((i) => i.code === 'unrecognized_keys') as
      | { path: (string | number)[]; keys: string[] }
      | undefined;
    expect(issue).toBeDefined();
    expect(issue!.path).toEqual(['manifest']);
    expect(issue!.keys).toEqual(['namesapce']);
  });

  it('through `devPlugins[]` — refused, with the refusal nested inside the union issue', () => {
    // `devPlugins` is a union of `ManifestSchema`, a string and a live entry (a
    // runtime plugin or a stack definition): a manifest object carrying an
    // unknown key fails EVERY branch, so the top-level issue is
    // `invalid_union` and the named refusal sits in its nested `errors`. Stated
    // here because it is what an author sees at this door: loud, but one level
    // deeper than the other doors (the state-machine row's known flattening
    // limitation, not a silent strip).
    const result = ObjectStackDefinitionSchema.safeParse({ manifest: legal(), devPlugins: [typo()] });
    expect(result.success).toBe(false);
    if (result.success) return;
    const union = result.error.issues.find((i) => i.code === 'invalid_union') as
      | { path: (string | number)[]; errors: Array<Array<{ code: string; keys?: string[] }>> }
      | undefined;
    expect(union).toBeDefined();
    expect(union!.path).toEqual(['devPlugins', 0]);
    const nested = union!.errors.flat().find((i) => i.code === 'unrecognized_keys');
    expect(nested, 'the named refusal is carried inside the union issue').toBeDefined();
    expect(nested!.keys).toEqual(['namesapce']);
  });

  it('through `devPlugins[]` — the nested shape is NOT keyless: the author reads the key, the surface and the rename', () => {
    // A card proposed reshaping the union above (refuted and pinned by commit 23c72be3c), on the premise that
    // `formatZodError` flattens the nested refusal away and leaves the author a
    // bare `Invalid input` at this one door. Measured on `origin/main`
    // `3386493f`: it does not. `formatZodIssue` descends `invalid_union` and
    // ranks the branches through `selectUnionBranches`
    // (`shared/union-branch-policy.ts`, #8318) — which drops the string arm as
    // kind-mismatch-only and renders the manifest branch verbatim. So the raw
    // shape pinned directly above is real, and it is NOT what the author sees.
    //
    // This is the standing guard on that difference. The pin above may only
    // ever be called a defect again by a measurement that gets past THIS
    // assertion first — the reshape it invited costs either the accept set
    // (`z.discriminatedUnion` routes on a literal FIELD value, which a bare
    // string entry cannot carry) or the published JSON Schema for the key (a
    // hand-rolled `typeof` router on a `z.custom` base emits `items: {}` in
    // place of the whole `anyOf`), and buys a message the author already has.
    const result = ObjectStackDefinitionSchema.safeParse({ manifest: legal(), devPlugins: [typo()] });
    expect(result.success).toBe(false);
    if (result.success) return;
    const rendered = formatZodError(result.error);
    expect(rendered).toContain('devPlugins.0');
    expect(rendered, 'the offending key is named').toContain('namesapce');
    expect(rendered, 'the surface is named').toContain('this package manifest');
    expect(rendered, 'the rename is offered').toContain('Did you mean `namesapce` \u2192 `namespace`?');
  });

  it('through `devPlugins[]` — that selection is structural, not an accident of this one fixture', () => {
    // The string arm's ONLY complaint about an object is `invalid_type` at the
    // branch root, so `isKindMismatchOnly` drops it for every object input —
    // the guarantee does not depend on the manifest branch happening to carry
    // exactly one issue. Two shapes that give it more than one:
    const alsoMissingRequired = () => {
      const { namespace: _ns, version: _v, ...rest } = legal();
      return { ...rest, namesapce: 'probe' };
    };
    const alsoWrongType = () => {
      const { namespace: _ns, ...rest } = legal();
      return { ...rest, namesapce: 'probe', version: 42 };
    };
    for (const entry of [alsoMissingRequired(), alsoWrongType()]) {
      const result = ObjectStackDefinitionSchema.safeParse({ manifest: legal(), devPlugins: [entry] });
      expect(result.success).toBe(false);
      if (result.success) continue;
      const rendered = formatZodError(result.error);
      expect(rendered).toContain('namesapce');
      expect(rendered).toContain('Did you mean `namesapce` \u2192 `namespace`?');
    }
  });

  it('through `devPlugins[]` — the accept side is unmoved: a string entry and a legal manifest both parse', () => {
    expect(ObjectStackDefinitionSchema.safeParse({ manifest: legal(), devPlugins: ['some-dev-plugin'] }).success).toBe(true);
    expect(ObjectStackDefinitionSchema.safeParse({ manifest: legal(), devPlugins: [legal()] }).success).toBe(true);
  });

  it('through `devPlugins[]` — every form the plugin page documents parses, and is returned as written', () => {
    class DevPlugin {
      name = 'com.example.dev';
      version = '1.0.0';
      async init() {}
      async start() {}
    }
    // Its own fields alone are a legal manifest; `init` is on the prototype.
    class ManifestShapedPlugin {
      id = 'com.example.dev-manifest-shaped';
      name = 'Dev tools';
      version = '1.0.0';
      type = 'plugin' as const;
      async init() {}
      async start() {}
    }
    expect(ManifestSchema.safeParse(new ManifestShapedPlugin()).success).toBe(true);
    const entries = [
      new DevPlugin(),
      new ManifestShapedPlugin(),
      { name: 'com.example.dev-object', init: async () => {}, start: async () => {} },
      '@example/dev-tools',
      defineStack({ manifest: legal() }),
    ];
    // Through the door an author uses, so the entry types are checked too.
    const stack = defineStack({ manifest: legal(), devPlugins: entries });
    expect(stack.devPlugins).toHaveLength(entries.length);
    // By identity: a copy of a class instance would have no `init` to call.
    entries.forEach((entry, i) => expect(stack.devPlugins![i]).toBe(entry));
  });

  it('through `devPlugins[]` — an object that is neither a plugin nor a stack definition is still refused', () => {
    const entries = [
      { name: 'com.example.no-init' },
      { ...legal(), init: 'not callable' },
      { manifest: 'com.example.probe' },
      42,
      null,
    ];
    for (const entry of entries) {
      const result = ObjectStackDefinitionSchema.safeParse({ manifest: legal(), devPlugins: [entry] });
      expect(result.success, JSON.stringify(entry)).toBe(false);
      expect(result.error!.issues.map((i) => [i.code, i.path])).toEqual([['invalid_union', ['devPlugins', 0]]]);
    }
  });
});

describe('the nested blocks inside `manifest:` are closed under the same measurement', () => {
  it('`contributes.kind` (for `kinds`) is refused at the block, with the rename', () => {
    const result = ManifestSchema.safeParse({ ...legal(), contributes: { kind: [{ id: 'sys.bi.report' }] } });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.path).toEqual(['contributes']);
    expect(issue.keys).toEqual(['kind']);
    expect(issue.message).toContain('Did you mean `kind` → `kinds`?');
  });

  it('`contributes.kinds[].glob` is refused at the entry — and is NOT pointed at the retired `globs` tombstone', () => {
    const result = ManifestSchema.safeParse({
      ...legal(),
      contributes: { kinds: [{ id: 'sys.bi.report', glob: ['**/*.report.ts'] }] },
    });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.path).toEqual(['contributes', 'kinds', 0]);
    expect(issue.keys).toEqual(['glob']);
    // `acceptsNothing`: a tombstone stays in the shape (writing it raises its
    // prescription) but never becomes a rename target — otherwise the fix
    // would signpost the author into a second rejection. (`glob` is one edit
    // from `globs`, so a rename channel that still saw the tombstone WOULD
    // offer it; the block's `history` sentence names `globs` only to say it is
    // retired.)
    expect(issue.message).not.toContain('Did you mean');
  });

  it('`engines.protocl` (for `protocol`) is refused at the block — the handshake range can no longer vanish in silence', () => {
    const result = ManifestSchema.safeParse({ ...legal(), engines: { protocl: '^17' } });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.path).toEqual(['engines']);
    expect(issue.keys).toEqual(['protocl']);
    expect(issue.message).toContain('Did you mean `protocl` → `protocol`?');
    // The exported block schema is the same door.
    expect(PluginEnginesSchema.safeParse({ protocl: '^17' }).success).toBe(false);
  });

  it('the legacy `engine.objectstak` is refused at the block', () => {
    const result = ManifestSchema.safeParse({ ...legal(), engine: { objectstack: '>=17.0.0', objectstak: '>=1.0.0' } });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.path).toEqual(['engine']);
    expect(issue.keys).toEqual(['objectstak']);
  });

  it('positive control: the live nested members still parse and are kept', () => {
    const parsed = ManifestSchema.parse({
      ...legal(),
      contributes: { kinds: [{ id: 'sys.bi.report', description: 'BI report kind' }] },
      engine: { objectstack: '>=17.0.0' },
      engines: { platform: '>=17.0.0 <18', protocol: '^17' },
    });
    expect(parsed.contributes?.kinds).toEqual([{ id: 'sys.bi.report', description: 'BI report kind' }]);
    expect(parsed.engine).toEqual({ objectstack: '>=17.0.0' });
    expect(parsed.engines).toEqual({ platform: '>=17.0.0 <18', protocol: '^17' });
  });
});

describe('the accept side does not move, and `main` is declared', () => {
  it('every live key parses and survives — the whole declared vocabulary in one manifest', () => {
    const full = {
      ...legal(),
      defaultDatasource: 'memory',
      scope: 'project' as const,
      permissions: { services: ['object'], hooks: ['record.beforeInsert'] },
      objects: ['./src/objects/*.object.ts'],
      datasources: ['./src/datasources/*.datasource.yml'],
      dependencies: { '@objectstack/plugin-auth': '^2.0.0' },
      contributes: { kinds: [{ id: 'sys.bi.report' }] },
      data: [],
      navigationContributions: [
        { app: 'setup', items: [{ id: 'nav_x', type: 'url' as const, label: 'X', url: '/x' }] },
      ],
      engine: { objectstack: '>=17.0.0' },
      runtime: 'sandbox' as const,
      packaging: 'bundled' as const,
      main: 'src/index.ts',
      integrity: { 'dist/index.mjs': 'sha256-x' },
    };
    const result = ManifestSchema.safeParse(full);
    expect(result.success).toBe(true);
    if (!result.success) return;
    for (const key of Object.keys(full)) {
      expect(result.data, `${key} must survive the parse`).toHaveProperty(key);
    }
  });

  it('`main` is accepted in both shapes the `os plugin build` door produces — the source manifest and the compiled one', () => {
    // Source: the author names the entry. Compiled: the build rewrites it to
    // the bundle and adds `integrity`. Both went through this schema
    // undeclared before the close; a naked `strictObject` would have refused
    // every plugin that names its entry.
    const source = ManifestSchema.safeParse({ ...legal(), type: 'plugin', main: 'src/index.ts' });
    expect(source.success).toBe(true);
    if (source.success) expect(source.data.main).toBe('src/index.ts');

    const compiled = ManifestSchema.safeParse({
      ...legal(),
      type: 'plugin',
      main: 'dist/index.mjs',
      integrity: { 'dist/index.mjs': 'sha256-x' },
    });
    expect(compiled.success).toBe(true);
    if (compiled.success) expect(compiled.data.main).toBe('dist/index.mjs');
  });

  it('a retired key still answers with its tombstone prescription — closing the surface did not replace it with a bare refusal', () => {
    for (const [key, value] of [
      ['capabilities', { implements: [] }],
      ['configuration', { title: 'Cfg' }],
      ['extensions', { a: 1 }],
    ] as const) {
      const result = ManifestSchema.safeParse({ ...legal(), [key]: value });
      expect(result.success, `${key} must refuse`).toBe(false);
      if (result.success) continue;
      // The tombstone's own issue, at the key, carrying the removal record —
      // and NO unrecognized_keys issue: the key is declared (as `never`), not unknown.
      const tombstone = result.error.issues.find((i) => i.path[0] === key);
      expect(tombstone, `${key} answers at its own path`).toBeDefined();
      expect(tombstone!.message).toMatch(new RegExp(`manifest\\.${key}.*removed in @objectstack/spec 17`, 's'));
      expect(unrecognized(result), `${key} is a tombstone, not an unknown key`).toBeUndefined();
    }
  });

  it('an aged-out retired key (`loading`, a 16.x kit) is refused as an unknown key naming the upgrade guide', () => {
    // #25767 (ADR-0087 D2 = A): the tombstone left the shape one major after
    // it retired, so the closed surface is what keeps the removal loud — the
    // strict refusal names the key and the guide the prescription moved to.
    const result = ManifestSchema.safeParse({ ...legal(), loading: { strategy: 'lazy' } });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.keys).toEqual(['loading']);
    expect(issue.message).toContain('https://objectstack.ai/docs/protocol-upgrade');
  });

  it('a near miss of a retired key is refused WITHOUT being pointed at the tombstone', () => {
    // `capabilitis` is one keystroke from the retired `capabilities`. The rename
    // channel must not send the author there — the second rejection would tell
    // them to delete what they were just told to write.
    const result = ManifestSchema.safeParse({ ...legal(), capabilitis: {} });
    expect(result.success).toBe(false);
    const issue = unrecognized(result)!;
    expect(issue.keys).toEqual(['capabilitis']);
    expect(issue.message).not.toContain('`capabilities`');
  });
});

describe('the `permissions` door names the surface and the rename, like every other door', () => {
  // ## What #16328 reported, and what was actually wrong
  //
  // The card measured `{ services: ['object'], hoooks: ['x'] }` refused with a
  // keyless `invalid_union` at `['permissions']` and attributed it to
  // `formatZodError` flattening the union's nested refusal away — the same
  // premise the earlier `devPlugins[]` card was filed on (refuted in commit 23c72be3c).
  //
  // Re-measured on `origin/main` `f89812e4d`: that premise is FALSE, and the
  // strictness ledger's `state-machine.zod.ts` row already says so in as many
  // words — the flattening was lifted at #4971 and consolidated into
  // `selectUnionBranches` (`shared/union-branch-policy.ts`) at #8318.
  // `formatZodIssue` descends `invalid_union`, drops the `z.array(z.string())`
  // arm as kind-mismatch-only, and renders the object arm verbatim. The RAW
  // issue list is keyless; what the author reads is not.
  //
  // The real defect was one level in: `PluginPermissionsSchema` was the one
  // closed object of the three known union doors that never adopted
  // `strictObject`. Born `.strict()` at #1487, it never passed through the
  // #4001 campaign, so its nested line was zod's own `Unrecognized key:
  // "hoooks"` — the key echoed, but no surface and no rename, while its two
  // sibling doors (`ManifestSchema` through `devPlugins[]`, and
  // `ActionRef` / `GuardRef`) carry all three.
  //
  // So this pins the CONTENT of the line, not the slot's shape.
  //
  // ## Since the flat-list arm retired, there is no union to descend
  //
  // `ManifestPermissionsSchema` WAS `z.union([z.array(z.string()), block])`;
  // the list arm retired (ADR-0049, ADR-0087 conversion
  // `manifest-permissions-string-list-removed`), so the slot is the block
  // itself and the block's own `unrecognized_keys` issue sits at
  // `['permissions']` directly, with no `invalid_union` envelope around it.
  // The CONTENT pinned below is unchanged — the same surface, the same rename,
  // the same curated aliases — which is the point: the retirement moved the
  // envelope, never the words. The list's own refusal is pinned in
  // `manifest-permissions-string-list.test.ts`.
  const near = () => ({ ...legal(), permissions: { services: ['object'], hoooks: ['x'] } });

  /**
   * The block's own `unrecognized_keys` issue at `['permissions']` — the shape
   * the first pin below measures raw.
   */
  const permissionsRefusal = (result: ReturnType<typeof ManifestSchema.safeParse>) => {
    if (result.success) throw new Error('expected the manifest to be refused');
    const nested = result.error.issues.find((i) => i.code === 'unrecognized_keys') as
      | { code: string; path: (string | number)[]; keys: string[] }
      | undefined;
    expect(nested, 'the named refusal is the block\'s own issue').toBeDefined();
    expect(nested!.path).toEqual(['permissions']);
    return nested!;
  };

  it('the author reads the key, the surface and the rename — through `formatZodError`', () => {
    const result = ManifestSchema.safeParse(near());
    expect(result.success).toBe(false);
    if (result.success) return;
    const rendered = formatZodError(result.error);
    expect(rendered).toContain('permissions');
    expect(rendered, 'the offending key is named').toContain('hoooks');
    expect(rendered, 'the surface is named').toContain('the `permissions` block of this package manifest');
    expect(rendered, 'the rename is offered').toContain('Did you mean `hoooks` → `hooks`?');
  });

  it('the named refusal is the block\'s own issue at `permissions` — no union envelope since the list arm retired', () => {
    // The raw shape: one `unrecognized_keys` issue, and no keyless
    // `invalid_union` above it any more.
    const result = ManifestSchema.safeParse(near());
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.some((i) => i.code === 'invalid_union'), 'no union envelope').toBe(false);
    const nested = permissionsRefusal(result) as { keys: string[]; message?: string };
    expect(nested.keys).toEqual(['hoooks']);
    expect(nested.message).toContain('Did you mean `hoooks` → `hooks`?');
  });

  it('the structured block\'s accept set does not move', () => {
    // #16328's negative control, and the reason a "fix" here could be worse
    // than the defect. The block is `z.object(shape, { error }).strict()`:
    // the shape and the strictness are unchanged, and an error map is consulted
    // only once an issue is already being raised. The retirement removed the
    // OTHER arm; nothing the block accepted is refused, nothing it refused is
    // accepted (the list's refusal is `manifest-permissions-string-list.test.ts`).
    expect(ManifestSchema.safeParse({ ...legal(), permissions: { services: ['object'] } }).success).toBe(true);
    expect(ManifestSchema.safeParse({ ...legal(), permissions: {} }).success).toBe(true);
    expect(ManifestSchema.safeParse({
      ...legal(),
      permissions: { services: ['object'], hooks: ['record.beforeInsert'], network: ['api.acme.com'], fs: [] },
    }).success).toBe(true);
  });

  it('every declared key is accepted alone — the candidate list cannot have drifted from the shape', () => {
    for (const key of ['services', 'hooks', 'network', 'fs']) {
      expect(
        ManifestSchema.safeParse({ ...legal(), permissions: { [key]: ['x'] } }).success,
        `${key} is declared and must parse`,
      ).toBe(true);
    }
  });

  it('a spelled-out abbreviation reaches `fs`, which edit distance never could', () => {
    const result = ManifestSchema.safeParse({ ...legal(), permissions: { filesystem: ['/tmp'] } });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(formatZodError(result.error)).toContain('Did you mean `filesystem` → `fs`?');
  });

  it('`paths` reaches `fs` too — the second half of the same unreachable pair', () => {
    // `paths` is 5 characters, so the fallback budget is
    // `Math.max(2, Math.floor(5 / 3))` = 2, and its nearest declared key is 4
    // edits away (`hooks` and `fs` tie). Nothing to overrule; the entry buys a
    // suggestion where the fallback offers none.
    const result = ManifestSchema.safeParse({ ...legal(), permissions: { paths: ['/tmp'] } });
    expect(result.success).toBe(false);
    if (result.success) return;
    const nested = permissionsRefusal(result);
    expect(nested.keys).toEqual(['paths']);
    expect(formatZodError(result.error)).toContain('Did you mean `paths` → `fs`?');
  });

  it('`hosts` overrules a LIVE wrong suggestion — without the alias the fallback answers `hooks`', () => {
    // The one alias of the three whose absence would be invisible: it does not
    // fill a silent gap, it overrides a confident wrong answer. `hosts` is 5
    // characters, so the budget is `Math.max(2, Math.floor(5 / 3))` = 2, and
    // `hosts` differs from the declared `hooks` by exactly 2 — so the bare
    // fallback reaches `hooks` and sends the author to lifecycle hooks on the
    // one block that also grants network access. Dropping the alias line makes
    // the assertion below read ``Did you mean `hosts` → `hooks`?``, which is
    // why the negative half is asserted and not only the positive one.
    const result = ManifestSchema.safeParse({ ...legal(), permissions: { hosts: ['api.acme.com'] } });
    expect(result.success).toBe(false);
    if (result.success) return;
    const nested = permissionsRefusal(result);
    expect(nested.keys).toEqual(['hosts']);
    const rendered = formatZodError(result.error);
    expect(rendered, 'the curated target is offered').toContain('Did you mean `hosts` → `network`?');
    expect(rendered, 'the reachable wrong answer is not').not.toContain('`hosts` → `hooks`');
  });

  it('the five doors that already named their key are untouched by this change', () => {
    // The hard acceptance limb: this change adds an error map to ONE block, so
    // no other door's message may move. Each of these is asserted in full
    // elsewhere in this file; here they are re-read together as the regression
    // baseline #16328 asked for.
    const doors: Array<[string, Record<string, unknown>, string]> = [
      ['manifest root', (() => { const { namespace: _n, ...r } = legal(); return { ...r, namesapce: 'probe' }; })(), 'Did you mean `namesapce` → `namespace`?'],
      ['contributes', { ...legal(), contributes: { kind: [{ id: 'sys.bi.report' }] } }, 'Did you mean `kind` → `kinds`?'],
      ['contributes.kinds entry', { ...legal(), contributes: { kinds: [{ id: 'sys.bi.report', descriptio: 'x' }] } }, 'Did you mean `descriptio` → `description`?'],
      ['engines', { ...legal(), engines: { protocl: '^17' } }, 'Did you mean `protocl` → `protocol`?'],
      ['engine (legacy)', { ...legal(), engine: { bogusKey: 'x' } }, 'Unrecognized key(s) on the legacy `engine` block'],
    ];
    for (const [name, input, expected] of doors) {
      const result = ManifestSchema.safeParse(input);
      expect(result.success, `${name} must refuse`).toBe(false);
      if (result.success) continue;
      expect(formatZodError(result.error), `${name} keeps its message`).toContain(expected);
    }
  });
});
