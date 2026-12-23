// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An agent's two gates — `agent.access` (an allow-list of user ids or
 * positions) and `agent.permissions` (entries a caller had to hold all of) —
 * RETIRED as whole keys (ADR-0049 enforce-or-remove, ruled void on
 * objectstack-ai/cloud#5023, #40906). An agent carries no gate of its own: it
 * acts as the person who runs it, under that person's permission sets, and
 * whether a person may use AI at all is the deployment's setting.
 *
 * Bookkeeping shapes, pinned below:
 *   1. Two `retiredKey()` tombstones on the strict `AgentSchema`, so each
 *      refusal carries the prescription and each key's input type is `never`.
 *   2. The three spellings that used to alias `access` (`allowedUsers`,
 *      `users`, `audience`) are answered with the retirement, never a rename
 *      onto a refused key; the `visibility` / `tenantId` guidance that used to
 *      send authors on to the two keys no longer names them.
 *   3. D2 conversion `agent-access-permissions-removed` (step 19), a delete of
 *      both keys from every `agents[]` entry, retired from the load path: a
 *      live author is refused, a stored or built agent replays clean.
 *   4. `RETIRED_KEYS_BY_MAJOR[19]` carries `ai/Agent:access` and
 *      `ai/Agent:permissions`, and the D3 entry
 *      `agent-access-permissions-retired` carries the judgement the conversion
 *      cannot make.
 *   5. Tree-scoped absence: nothing inside the declared radius still authors
 *      either key on an agent.
 *
 * On the assertion set: a schema refusal raises a `ZodError` whose issues carry
 * `code` and `path` but no ADR-0112 `status` — that envelope belongs to the
 * authoring door, `defineStack`, which is pinned with its `code` and `status`
 * below.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { applyConversions, collectConversionNotices } from '../conversions/apply';
import { ALL_CONVERSIONS } from '../conversions/registry';
import { applyConversionsToStoredItem } from '../conversions/stored';
import { MIGRATIONS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../migrations/registry';
import { defineStack, ObjectStackDefinitionSchema } from '../stack.zod';
import { AgentSchema, type Agent } from './agent.zod';

const MIGRATE_SENTENCE =
  'Run `os migrate meta --from 19.0` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const CONVERSION_ID = 'agent-access-permissions-removed';

const BASE_AGENT = {
  name: 'hr_agent',
  label: 'HR Agent',
  role: 'Assistant',
  instructions: 'Answer HR questions.',
} as const;

/** The two tombstones' prescriptions. Unanchored: a thrown `ZodError`'s message is the JSON of its issues. */
const PRESCRIPTION = {
  access:
    /`agent\.access` was removed in @objectstack\/spec 19\.1\.0 \(ADR-0049 enforce-or-remove\) — an agent carries no gate of its own.*Delete the key\. An agent acts as the person who runs it/s,
  permissions:
    /`agent\.permissions` was removed in @objectstack\/spec 19\.1\.0 \(ADR-0049 enforce-or-remove\) — an agent carries no gate of its own.*Delete the key\. An agent acts as the person who runs it/s,
} as const;

const KEYS = ['access', 'permissions'] as const;

/** The one refusal `defineStack` raised, as its ADR-0112 envelope. */
const stackRefusal = (agent: Record<string, unknown>) => {
  let thrown: unknown;
  try {
    defineStack({
      manifest: { id: 'com.example.agent-access', name: 'agent_access', version: '1.0.0', type: 'app' },
      agents: [agent],
    } as never);
  } catch (e) {
    thrown = e;
  }
  return thrown as { code?: string; status?: number; issues?: Array<{ path: PropertyKey[]; message: string }> };
};

describe('agent access / permissions retirement — the tombstones, at every door that carries an agent', () => {
  it('refuses EVERY value of either key with its prescription — a list, an empty list, and non-lists', () => {
    for (const key of KEYS) {
      for (const value of [['hr_team', 'user_42'], [], 'hr_team', null, 0]) {
        const r = AgentSchema.safeParse({ ...BASE_AGENT, [key]: value });
        expect(r.success, `${key}: ${JSON.stringify(value)}`).toBe(false);
        const issues = r.error!.issues;
        expect(issues).toHaveLength(1);
        expect(issues[0].code).toBe('invalid_type');
        expect(issues[0].path).toEqual([key]);
        expect(issues[0].message).toMatch(PRESCRIPTION[key]);
        // House convention 1: the fully-qualified key, in backticks, opens it.
        expect(issues[0].message.startsWith(`\`agent.${key}\` was removed`)).toBe(true);
        expect(issues[0].message.endsWith(MIGRATE_SENTENCE)).toBe(true);
      }
    }
  });

  it('CONTROL — the same agent without either key parses, so each refusal above is the key and nothing else', () => {
    const r = AgentSchema.safeParse(BASE_AGENT);
    expect(r.success, JSON.stringify(r.error?.issues ?? [])).toBe(true);
    expect(r.data).not.toHaveProperty('access');
    expect(r.data).not.toHaveProperty('permissions');
  });

  it('answers each former alias of `access` with the retirement, never a rename onto the refused key', () => {
    for (const alias of ['allowedUsers', 'users', 'audience']) {
      const r = AgentSchema.safeParse({ ...BASE_AGENT, [alias]: ['hr_team'] });
      expect(r.success, alias).toBe(false);
      const issues = r.error!.issues;
      expect(issues).toHaveLength(1);
      expect(issues[0].code).toBe('unrecognized_keys');
      expect(issues[0].message).toContain(`\`agent.access\` (which \`${alias}\` aliased) was removed`);
      expect(issues[0].message).not.toMatch(/did you mean/i);
    }
    // CONTROL: a live alias of the same table still renames.
    const live = AgentSchema.safeParse({ ...BASE_AGENT, enabled: false });
    expect(live.success).toBe(false);
    expect(live.error!.issues[0].message).toMatch(/active/);
  });

  it('the `visibility` / `tenantId` / `allowedTopics` guidance no longer sends authors on to either retired key', () => {
    for (const [extra, at] of [
      [{ visibility: 'private' }, 'visibility'],
      [{ tenantId: 't1' }, 'tenantId'],
      [{ guardrails: { allowedTopics: ['hr'] } }, 'allowedTopics'],
    ] as const) {
      const r = AgentSchema.safeParse({ ...BASE_AGENT, ...extra });
      expect(r.success, at).toBe(false);
      const message = r.error!.issues[0].message;
      expect(message, at).toContain('acts as the person who runs it');
      expect(message, at).not.toMatch(/`access`|`permissions`/);
    }
  });

  it('the walked shape keeps both keys — each tombstone stays reachable for its refusal', () => {
    for (const key of KEYS) expect(Object.keys(AgentSchema.shape)).toContain(key);
    expect(Object.keys(AgentSchema.shape), 'CONTROL: a live neighbour').toContain('active');
  });

  it('fails tsc at the authoring site: the input type of each key is `never`', () => {
    const withAccess: Agent = {
      ...BASE_AGENT,
      // @ts-expect-error — `access` is a retiredKey() tombstone: its input type is `never`.
      access: ['hr_team'],
    };
    const withPermissions: Agent = {
      ...BASE_AGENT,
      // @ts-expect-error — `permissions` is a retiredKey() tombstone: its input type is `never`.
      permissions: ['hr_reader'],
    };
    // The parse channel agrees with the type channel on the same literals.
    expect(() => AgentSchema.parse(withAccess)).toThrow(PRESCRIPTION.access);
    expect(() => AgentSchema.parse(withPermissions)).toThrow(PRESCRIPTION.permissions);
  });

  it('the authoring door, defineStack, refuses each with the STACK_SCHEMA_INVALID envelope — never strips it', () => {
    for (const key of KEYS) {
      const refusal = stackRefusal({ ...BASE_AGENT, [key]: ['hr_team'] });
      expect(refusal?.code, key).toBe('STACK_SCHEMA_INVALID');
      expect(refusal?.status, key).toBe(422);
      expect(refusal.issues).toHaveLength(1);
      expect(refusal.issues?.[0]?.path).toEqual(['agents', 0, key]);
      expect(refusal.issues?.[0]?.message).toMatch(PRESCRIPTION[key]);
    }
  });
});

describe('agent access / permissions retirement — the D2 conversion', () => {
  const persisted = () => ({ ...BASE_AGENT, active: true, access: ['hr_team', 'user_42'], permissions: ['hr_reader'] });

  it('a STORED agent row carrying both keys replays clean through the rehydration seam', () => {
    const notices: Array<{ conversionId?: string; path?: string; from?: string; to?: string }> = [];
    const rehydrated = applyConversionsToStoredItem('agent', persisted(), {
      onNotice: (n) => notices.push(n as { conversionId?: string; path?: string; from?: string; to?: string }),
    }) as Record<string, unknown>;
    expect(notices.map((n) => [n.conversionId, n.path, n.from, n.to])).toEqual([
      [CONVERSION_ID, 'agents[0].access', 'access', '(removed)'],
      [CONVERSION_ID, 'agents[0].permissions', 'permissions', '(removed)'],
    ]);
    // CONTROL: every live key on the same row survives byte-for-byte.
    expect(rehydrated).toEqual({ ...BASE_AGENT, active: true });
    // And the rehydrated row is exactly what the write door accepts now.
    expect(AgentSchema.safeParse(rehydrated).success).toBe(true);
    // CONTROL: the row as stored is refused by that door, so the seam is what made it parse.
    expect(AgentSchema.safeParse(persisted()).success).toBe(false);
  });

  it('a persisted artifact is REFUSED at the boot door before the conversion and ACCEPTED after it', () => {
    const artifact = () => ({ agents: [persisted()] });
    const before = ObjectStackDefinitionSchema.safeParse(artifact());
    expect(before.success).toBe(false);
    expect(JSON.stringify(before.error?.issues ?? [])).toContain('`agent.access` was removed');
    const after = ObjectStackDefinitionSchema.safeParse(applyConversions(artifact(), { includeRetired: true }));
    expect(after.success, JSON.stringify(after.error?.issues ?? [])).toBe(true);
  });

  it('touches only agents: the stack\'s own `permissions` collection and an object\'s `access` ride through untouched', () => {
    const stackPermissions = [{ name: 'hr_reader', objects: { hr_case: { allowRead: true } } }];
    const objectAccess = { default: 'private' };
    const input = {
      objects: [{ name: 'hr_case', access: objectAccess }],
      permissions: stackPermissions,
      agents: [persisted()],
    };
    const { stack, notices } = collectConversionNotices(input, { includeRetired: true });
    expect(notices.filter((n) => n.conversionId === CONVERSION_ID)).toHaveLength(2);
    expect(stack.permissions).toBe(stackPermissions);
    expect((stack.objects as Array<Record<string, unknown>>)[0]!.access).toBe(objectAccess);
  });

  it('is idempotent by construction, and leaves an agent without either key untouched by reference', () => {
    const input = { agents: [persisted(), { ...BASE_AGENT, name: 'plain_agent' }] };
    const { stack, notices } = collectConversionNotices(input, { includeRetired: true });
    expect(notices.filter((n) => n.conversionId === CONVERSION_ID)).toHaveLength(2);
    expect((stack.agents as unknown[])[1]).toBe(input.agents[1]);
    const replay = collectConversionNotices(stack, { includeRetired: true });
    expect(replay.notices).toHaveLength(0);
    expect(replay.stack).toBe(stack);
  });

  it('is retired from the load path — a live author is refused at parse, never silently rewritten', () => {
    const input = { agents: [persisted()] };
    const { stack, notices } = collectConversionNotices(input);
    expect(notices.filter((n) => n.conversionId === CONVERSION_ID)).toHaveLength(0);
    expect(stack).toEqual(input);
  });

  it('is registered under major 19: the exact keys, the chain step, and one D3 entry', () => {
    expect(RETIRED_KEYS_BY_MAJOR[19]).toContain('ai/Agent:access');
    expect(RETIRED_KEYS_BY_MAJOR[19]).toContain('ai/Agent:permissions');
    expect(MIGRATIONS_BY_MAJOR[19]!.conversionIds).toContain(CONVERSION_ID);
    const conversion = ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID);
    expect(conversion, 'the D2 conversion must be registered').toBeDefined();
    expect(conversion!.toMajor).toBe(19);
    expect(conversion!.retiredFromLoadPath).toBe(true);
    expect(conversion!.surface).toBe('agent.access / agent.permissions');
    const d3 = MIGRATIONS_BY_MAJOR[19]!.semantic.filter((s) => s.id === 'agent-access-permissions-retired');
    expect(d3).toHaveLength(1);
    expect(d3[0]!.conversionIds).toEqual([CONVERSION_ID]);
    expect(d3[0]!.reason).toContain(`\`${CONVERSION_ID}\``);
  });
});

// ─── Tree-scoped absence, with a DECLARED radius ─────────────────────────────
//
// `tsc` is the primary sweeper — `retiredKey()` types both keys `never` on
// `Agent`, so every TYPED authoring site fails to compile. The residue is what
// `tsc` never judges: JSON, MD/MDX code fences, untyped `.js`, and TS literals
// typed `any` / `unknown`. This walk covers that residue across the five repo
// roots `scripts/cross-package-test-inputs.mjs` already declares for
// `@objectstack/spec#test` (mirrored in `turbo.json`), plus the example apps'
// own `src/` trees, declared there as `examples/*/src/**/*.ts`.
//
// The matcher judges the AUTHORING SHAPE, never a mention. `access` and
// `permissions` are far too common to judge alone — an object's `access`
// block and a stack's `permissions` collection share the names — so it reads
// each object literal's OWN keys (a brace-depth scan that skips strings and
// comments) and flags one that declares `instructions` (the agent's prompt)
// beside `access` or `permissions` written as a LIST. A skill also declares
// `instructions`; its `permissions` key is refused by the skill's own schema
// (`skill.zod.ts`), and the one file that authors it to pin that refusal is
// excluded below. In MD/MDX only fenced code is read: prose apostrophes are no
// string delimiters. The bound, stated: an agent assembled by spread or under
// computed keys, YAML, and `docs/**`, `.claude/**`, `.github/**`, `ui/**` and
// the repo-root files are outside what this walk sees. `ui/` is left out on
// purpose: it is no input `@objectstack/spec#test` declares, and its one reader
// of either key (the Studio agent preview's `permissions` rail) left with this
// retirement, pinned there by the preview's own suite
// (`automationPreviews.i18n-10862.test.tsx`), while `Type Check UI` compiles
// every typed `ui/` site against the tombstones.
describe('tree-scoped absence: nothing inside the declared radius still authors an agent access list or permission list', () => {
  const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const REPO_ROOT = path.resolve(SPEC_ROOT, '../..');
  const THIS_FILE = path.relative(REPO_ROOT, fileURLToPath(import.meta.url)).split(path.sep).join('/');

  /** The walked roots — declared in `scripts/cross-package-test-inputs.mjs` under `@objectstack/spec`. */
  const WALK_ROOTS = ['packages', 'examples', 'skills', 'content', 'scripts'];
  const CODE_EXT = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json']);
  const PROSE_EXT = new Set(['.md', '.mdx']);
  /** Under `examples/` the non-code extensions, plus `.ts` inside an app's own `src/` tree. */
  const EXAMPLES_EXT = new Set(['.json', '.md', '.mdx']);
  const EXAMPLE_APP_SRC_TS = /^examples\/[^/]+\/src\/.+\.ts$/;
  const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', '.turbo', '.cache', '.objectstack', 'coverage', '.next', '.source']);

  /**
   * Each object literal's own keys, with whether the value opens a list. A
   * scan, not a parser: strings (`'`, `"`, backtick) and comments are skipped,
   * and a key is an identifier or quoted name followed by `:` at the current
   * depth. A ternary's `a ? b : c` can add a spurious key, which only ever
   * widens what is judged.
   */
  const offendingObject = (text: string): string | null => {
    type Frame = { keys: Set<string>; lists: Set<string> };
    const stack: Frame[] = [];
    let i = 0;
    const n = text.length;
    const judgeFrame = (f: Frame): string | null => {
      if (!f.keys.has('instructions')) return null;
      for (const key of ['access', 'permissions']) if (f.lists.has(key)) return key;
      return null;
    };
    while (i < n) {
      const c = text[i]!;
      if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i += 1;
        continue;
      }
      if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        i = end < 0 ? n : end + 2;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        let j = i + 1;
        while (j < n && text[j] !== c) {
          if (text[j] === '\\') j += 1;
          else if (c !== '`' && text[j] === '\n') break;
          j += 1;
        }
        const literal = text.slice(i + 1, j);
        i = j + 1;
        // A quoted key: `"access": [` (JSON).
        if (c !== '`' && stack.length > 0) {
          const after = /^\s*:\s*(\[)?/.exec(text.slice(i, i + 64));
          if (after) {
            stack[stack.length - 1]!.keys.add(literal);
            if (after[1]) stack[stack.length - 1]!.lists.add(literal);
          }
        }
        continue;
      }
      if (c === '{') {
        stack.push({ keys: new Set(), lists: new Set() });
        i += 1;
        continue;
      }
      if (c === '}') {
        const f = stack.pop();
        if (f) {
          const hit = judgeFrame(f);
          if (hit) return hit;
        }
        i += 1;
        continue;
      }
      if (/[A-Za-z_$]/.test(c) && (i === 0 || !/[\w$.]/.test(text[i - 1]!))) {
        const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 128))!;
        const ident = m[0];
        i += ident.length;
        if (stack.length > 0) {
          const after = /^\s*:\s*(\[)?/.exec(text.slice(i, i + 64));
          if (after) {
            stack[stack.length - 1]!.keys.add(ident);
            if (after[1]) stack[stack.length - 1]!.lists.add(ident);
          }
        }
        continue;
      }
      i += 1;
    }
    return null;
  };

  /** MD/MDX: only the content of fenced code blocks is code. */
  const fencedCode = (text: string): string => {
    const out: string[] = [];
    const re = /^[ \t]*(```|~~~)[^\n]*\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.push(m[2]!);
    return out.join('\n');
  };

  const judge = (text: string, ext: string): string | null =>
    offendingObject(PROSE_EXT.has(ext) ? fencedCode(text) : text);

  /**
   * Structural exclusions — the retirement kit, each with its reason. ⛔ NOT an
   * allowlist file (`spec-property-retirement` §4): every entry's JOB is to
   * spell the retired key.
   */
  const EXCLUDED = new Set([
    // This pin authors both keys to assert their refusal and their conversion.
    THIS_FILE,
    // A SKILL's `permissions`, refused by the skill's own schema: its suite
    // authors one to pin that refusal (a skill also declares `instructions`).
    'packages/spec/src/ai/skill.test.ts',
  ]);
  const EXCLUDED_PREFIXES = [
    // The D2 conversion's fixture authors the pre-retirement agent on purpose.
    'packages/spec/src/conversions/',
    // Release-owned prose records the removal; never edited by a code PR.
    'content/docs/releases/',
    // GITIGNORED build output (`packages/spec/json-schema/`), reached only
    // because this is a FILESYSTEM walk. Its source is `agent.zod.ts`.
    'packages/spec/json-schema/',
  ];
  /** tsup's own bundle of `tsup.config.ts`, written and deleted mid-build. */
  const TSUP_BUNDLED_CONFIG = /\.bundled_[^./]+\.mjs$/;

  /** Tolerates ONLY a path that vanished mid-walk; every other read fault is re-raised. */
  const readIfPresent = (full: string): string | undefined => {
    try {
      return fs.readFileSync(full, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      return undefined;
    }
  };

  it('the matcher recognises an authoring and ignores a prose mention and a neighbour (anti-vacuity)', () => {
    // Offenders — the retired shapes, in each syntax the walk reads.
    expect(judge("defineAgent({ name: 'a', instructions: 'x', access: ['hr_team'] })", '.ts')).toBe('access');
    expect(judge("const a = {\n  name: 'a',\n  model: { temperature: 0.2 },\n  instructions: `long\nprompt`,\n  permissions: [\n    'hr_reader',\n  ],\n};", '.ts')).toBe('permissions');
    expect(judge('{ "agents": [{ "name": "a", "instructions": "x", "permissions": ["p"] }] }', '.json')).toBe('permissions');
    expect(judge("Prose, don't stop.\n\n```ts\ndefineAgent({ instructions: 'x', access: [] });\n```\n", '.mdx')).toBe('access');
    // Neighbours that must NOT match.
    expect(judge("defineStack({ permissions: [salesUser], agents: [{ name: 'a', instructions: 'x' }] })", '.ts')).toBeNull();
    expect(judge("defineObject({ name: 'o', access: { default: 'private' } })", '.ts')).toBeNull();
    expect(judge("access: retiredKey(AGENT_ACCESS_RETIRED), instructions: z.string()", '.ts')).toBeNull();
    expect(judge("{ instructions: 'x', skills: ['s'] }", '.ts')).toBeNull();
    expect(judge("// { instructions: 'x', access: ['a'] }\nconst s = \"{ instructions: 'x', access: ['a'] }\";", '.ts')).toBeNull();
    expect(judge("Prose { instructions: 'x', access: ['a'] } outside a fence.", '.md')).toBeNull();
  });

  it('no agent access or permission list survives inside the declared radius outside the retirement kit', () => {
    const offenders: string[] = [];
    let visited = 0;
    let exampleSources = 0;
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/');
        if (entry.isDirectory()) {
          if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
          walk(full);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name);
        const scanned = rel.startsWith('examples/')
          ? EXAMPLES_EXT.has(ext) || EXAMPLE_APP_SRC_TS.test(rel)
          : CODE_EXT.has(ext) || PROSE_EXT.has(ext);
        if (!scanned) continue;
        if (entry.name === 'CHANGELOG.md') continue; // release prose records the removal
        if (EXCLUDED.has(rel) || EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))) continue;
        if (TSUP_BUNDLED_CONFIG.test(entry.name)) continue;
        visited += 1;
        if (EXAMPLE_APP_SRC_TS.test(rel)) exampleSources += 1;
        const text = readIfPresent(full);
        if (text === undefined) continue;
        const hit = judge(text, ext);
        if (hit) offenders.push(`${rel} authors an agent \`${hit}\` list`);
      }
    };
    for (const root of WALK_ROOTS) walk(path.join(REPO_ROOT, root));
    // Anti-vacuity: the walk really covered the tree, and the example apps'
    // sources were really read.
    expect(visited).toBeGreaterThan(1000);
    expect(exampleSources).toBeGreaterThan(50);
    expect(offenders, 'an agent access or permission list means the retirement is being undone').toEqual([]);
  });
});
