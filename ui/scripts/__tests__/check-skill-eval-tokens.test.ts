import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Plain-JS CI helper. Its types are INFERRED from the .mjs source by
// `tsconfig.scripts.json` (`allowJs`), so no `@ts-expect-error` here —
// re-adding one is now itself an error (TS2578). See objectui#3494.
import {
  EXIT_CODES,
  IDENT_CHAR,
  KNOWN_UNTAUGHT_EVAL_TOKENS,
  ORACLE,
  SCAN_ROOTS,
  analyze,
  countSubstring,
  countWholeToken,
  listBundles,
  rowKey,
} from '../check-skill-eval-tokens.mjs';
import { ownAnswerHits, scanCatalogOwnAnswer } from '../skill-eval-own-answer.mjs';

/**
 * objectui#7461 — the test for `scripts/check-skill-eval-tokens.mjs`.
 *
 * ## What this file covers, and what it leaves to `--self-test`
 *
 * Everything here runs on an UNBUILT tree with no install, because that is what
 * the gate itself needs: its whole input is text in the checkout. The split
 * against `--self-test` is therefore not the one `check-skill-examples.test.ts`
 * makes (there, the compiler half needs a built workspace). Here it is by
 * AUDIENCE: `--self-test` is the probe the workflow runs so a gate broken into
 * permanent green is caught in CI, and this file pins the things a future edit
 * could quietly change — the oracle identity, the boundary rule's exact edges,
 * the shrink-only direction of the baseline, and the wiring.
 *
 * Both are needed and neither substitutes: a self-test nobody runs is a probe
 * that passes, and a wiring assertion cannot see a boundary rule regress.
 *
 * The fixtures are throwaway trees, never the real bundle: a committed fixture
 * eval would have to assert a deliberately untaught token, and something else in
 * this repository would eventually scan it — the reasoning
 * `check-skills-paths.test.ts` states for its own trees.
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Builds a throwaway tree and hands the caller its root. */
function withTree<T>(
  build: (write: (rel: string, contents: string) => void) => void,
  run: (dir: string) => T,
): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-skill-eval-tokens-'));
  const write = (rel: string, contents: string) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };
  try {
    build(write);
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const evalDoc = (assertions: unknown, id = 1) =>
  JSON.stringify({ skill_name: 'fixture', evals: [{ id, prompt: 'p', expected_output: 'e', files: [], assertions }] });

describe('the whole-token rule', () => {
  /**
   * objectui#7405 measured these three, and they are the entire argument for
   * comparing whole tokens. Two of them the rule closes; the third it cannot,
   * and pinning that here is what stops a future reader from mistaking this
   * gate's green for a semantic guarantee.
   */
  it('does not match `view` inside `// vite preview`', () => {
    expect(countWholeToken('// vite preview', 'view')).toBe(0);
    expect(countSubstring('// vite preview', 'view')).toBe(1);
  });

  it('does not match `FieldWidgetProps` inside `FieldWidgetPropsSchema`', () => {
    expect(countWholeToken('import { FieldWidgetPropsSchema } from "x";', 'FieldWidgetProps')).toBe(0);
    expect(countSubstring('FieldWidgetPropsSchema', 'FieldWidgetProps')).toBe(1);
  });

  it('DOES match `create` in `create: vi.fn()` — the stated limit of this gate', () => {
    // ⚠️ Not a defect and not fixable by any token rule: `create` really is a
    // whole token there. The mismatch objectui#7405 recorded was SEMANTIC — the
    // eval meant the form mode, the guide had a mocked dataSource method. So a
    // green here means "the bundle says this word", never "the bundle teaches
    // what the eval means". Pinned so the boundary stays stated.
    expect(countWholeToken("create: vi.fn().mockResolvedValue({ id: '1' })", 'create')).toBe(1);
  });

  it('binds on a boundary only where the token itself is identifier-shaped', () => {
    // Both ends identifier-shaped: a full word match.
    expect(countWholeToken('the view name', 'view')).toBe(1);
    expect(countWholeToken('overview', 'view')).toBe(0);
    // Left end only: `t(` must not be found inside `format(`.
    expect(countWholeToken('format( and t( here', 't(')).toBe(1);
    // Neither end: an exact substring, which is what such a token means.
    expect(countWholeToken('a "props": { b', '"props": {')).toBe(1);
    expect(countWholeToken('x && y', '&&')).toBe(1);
  });

  it('treats a digit as continuing an identifier, so `xl` does not match `2xl`', () => {
    expect(countWholeToken('the 2xl step', 'xl')).toBe(0);
    expect(countWholeToken('up to xl only', 'xl')).toBe(1);
  });

  it('is case-sensitive — `Type` must not vouch for `type`', () => {
    expect(countWholeToken('Type is not type', 'type')).toBe(1);
  });

  it('handles hyphenated and scoped tokens without treating the punctuation as a boundary hole', () => {
    expect(countWholeToken('use grid-cols-1 here', 'grid-cols-1')).toBe(1);
    expect(countWholeToken('grid-cols-12', 'grid-cols-1')).toBe(0);
    expect(countWholeToken('from "@object-ui/mobile"', '@object-ui/mobile')).toBe(1);
    expect(countWholeToken('from "@object-ui/mobiles"', '@object-ui/mobile')).toBe(0);
  });

  it('never matches the empty token, rather than matching everywhere', () => {
    expect(countWholeToken('anything', '')).toBe(0);
    expect(countSubstring('anything', '')).toBe(0);
  });

  it('escapes regex metacharacters in the token', () => {
    // `${` and `${data.` are real tokens in this corpus; treating them as a
    // pattern would either throw or match the wrong thing.
    expect(countWholeToken('value is ${data.total}', '${data.')).toBe(1);
    expect(countWholeToken('value is ${data.total}', '${')).toBe(1);
    expect(countWholeToken('a.b', 'a.b')).toBe(1);
    expect(countWholeToken('axb', 'a.b')).toBe(0);
  });

  it('exports the identifier class the boundary rule is stated in terms of', () => {
    for (const ch of ['a', 'Z', '0', '_', '$']) expect(IDENT_CHAR.test(ch)).toBe(true);
    for (const ch of ['-', '.', ':', '/', '"', ' ', '(']) expect(IDENT_CHAR.test(ch)).toBe(false);
  });
});

describe('the oracle', () => {
  it('is bundle-wide, declared rather than inferred from the walker', () => {
    expect(ORACLE).toBe('bundle-wide');
    expect(SCAN_ROOTS).toEqual(['skills']);
  });

  it('accepts a token taught in a SIBLING file of the same bundle', () => {
    // The disagreement comment 5514262423 measured: `registerComponent` is
    // taught in `guides/plugin-development.md` and required by an eval whose
    // basename is `page-builder`. Honest under this oracle; a defect under the
    // rejected one.
    withTree(
      (write) => {
        write('skills/fixture/guides/page-builder.md', 'A page builder guide.\n');
        write('skills/fixture/guides/plugin-development.md', 'Call scope.registerComponent(type, c).\n');
        write('skills/fixture/evals/page-builder.json', evalDoc({ must_contain: ['registerComponent'], must_not_contain: [] }));
      },
      (root) => {
        const r = analyze({ root, baseline: new Set<string>() });
        expect(r.red).toEqual([]);
        expect(r.redPerGuide.map((x: { token: string }) => x.token)).toEqual(['registerComponent']);
      },
    );
  });

  it('scores each bundle against its OWN markdown, never a neighbour bundle', () => {
    // Today there is one bundle, so this can only be wrong later — which is
    // exactly when nobody would be looking.
    withTree(
      (write) => {
        write('skills/alpha/guides/a.md', 'alphaOnlyToken\n');
        write('skills/alpha/evals/a.json', evalDoc({ must_contain: ['alphaOnlyToken'], must_not_contain: [] }));
        write('skills/beta/guides/b.md', 'betaOnlyToken\n');
        write('skills/beta/evals/b.json', evalDoc({ must_contain: ['alphaOnlyToken'], must_not_contain: [] }));
      },
      (root) => {
        expect(listBundles(root).map((b: { rel: string }) => b.rel)).toEqual(['skills/alpha', 'skills/beta']);
        const r = analyze({ root, baseline: new Set<string>() });
        expect(r.red.map((x: { key: string }) => x.key)).toEqual(['skills/beta/evals/b.json eval 1 alphaOnlyToken']);
      },
    );
  });

  it('reds a substring-only match and says so', () => {
    withTree(
      (write) => {
        write('skills/fixture/guides/a.md', 'heavy widgets (grids, charts, kanbans)\n');
        write('skills/fixture/evals/a.json', evalDoc({ must_contain: ['chart'], must_not_contain: [] }));
      },
      (root) => {
        const r = analyze({ root, baseline: new Set<string>() });
        expect(r.red).toHaveLength(1);
        expect(r.red[0].bundleWhole).toBe(0);
        expect(r.red[0].bundleSubstring).toBe(1);
      },
    );
  });
});

describe('must_not_contain is never scored against the guides', () => {
  it('does not red on an entry absent from every guide', () => {
    withTree(
      (write) => {
        write('skills/fixture/guides/a.md', 'taughtToken\n');
        write(
          'skills/fixture/evals/a.json',
          evalDoc({
            must_contain: ['taughtToken'],
            // objectui#7370 spelled one deliberately as a quoted key fragment.
            must_not_contain: ['nothingInAnyGuideSaysThis', '"props": {', 'return <div'],
          }),
        );
      },
      (root) => {
        const r = analyze({ root, baseline: new Set<string>() });
        expect(r.red).toEqual([]);
        expect(r.shapeFindings).toEqual([]);
        // And it produces no ROW at all — the array is not part of the judgement.
        expect(r.rows.map((x: { token: string }) => x.token)).toEqual(['taughtToken']);
      },
    );
  });

  it('still shape-checks it — an empty entry or a non-array is a finding', () => {
    withTree(
      (write) => {
        write('skills/fixture/guides/a.md', 'taughtToken\n');
        write('skills/fixture/evals/a.json', evalDoc({ must_contain: ['taughtToken'], must_not_contain: ['', 7] }));
      },
      (root) => {
        const r = analyze({ root, baseline: new Set<string>() });
        expect(r.shapeFindings).toHaveLength(2);
        expect(r.shapeFindings.every((f: { reason: string }) => f.reason === 'bad-token')).toBe(true);
        expect(r.red).toEqual([]);
      },
    );
  });

  it("refuses an entry the case's own expected_output contains, and passes its narrowed form", () => {
    const run = (mustNotContain: string[]) =>
      withTree(
        (write) => {
          write('skills/fixture/guides/a.md', 'taughtToken\n');
          write(
            'skills/fixture/evals/a.json',
            JSON.stringify({
              skill_name: 'fixture',
              evals: [
                {
                  id: 4,
                  prompt: 'p',
                  expected_output: 'Uses taughtToken; no `fuzzy` knob.',
                  files: [],
                  assertions: { must_contain: ['taughtToken'], must_not_contain: mustNotContain },
                },
              ],
            }),
          );
        },
        (root) => analyze({ root, baseline: new Set<string>() }),
      );
    const refused = run(['fuzzy', 'boost']);
    expect(refused.shapeFindings).toHaveLength(1);
    expect(refused.shapeFindings[0]).toMatchObject({
      site: 'skills/fixture/evals/a.json eval 4',
      reason: 'forbids-own-answer',
    });
    expect(refused.red).toEqual([]);
    expect(run(['fuzzy:', 'boost']).shapeFindings).toEqual([]);
  });
});

describe('the baseline is shrink-only', () => {
  const build = (write: (rel: string, contents: string) => void) => {
    write('skills/fixture/guides/a.md', 'taughtToken and charts\n');
    write(
      'skills/fixture/evals/a.json',
      evalDoc({ must_contain: ['taughtToken', 'chart', 'neverTaught'], must_not_contain: [] }),
    );
  };
  const CHART = 'skills/fixture/evals/a.json eval 1 chart';
  const NEVER = 'skills/fixture/evals/a.json eval 1 neverTaught';

  it('is EMPTY at landing, because the chosen oracle has no red rows', () => {
    expect([...KNOWN_UNTAUGHT_EVAL_TOKENS]).toEqual([]);
  });

  it('suppresses exactly its own row and nothing else', () => {
    withTree(build, (root) => {
      const r = analyze({ root, baseline: new Set([CHART]) });
      expect(r.red.map((x: { key: string }) => x.key).sort()).toEqual([CHART, NEVER].sort());
      expect(r.fresh.map((x: { key: string }) => x.key)).toEqual([NEVER]);
      expect(r.stale).toEqual([]);
    });
  });

  it('reports a row whose red is gone as STALE, so the list can only shrink', () => {
    withTree(build, (root) => {
      const r = analyze({ root, baseline: new Set([CHART, NEVER, 'skills/fixture/evals/a.json eval 1 taughtToken']) });
      expect(r.fresh).toEqual([]);
      expect(r.stale).toEqual(['skills/fixture/evals/a.json eval 1 taughtToken']);
    });
  });

  it('keys a row by file, eval and token, keeping a token with spaces whole', () => {
    expect(rowKey('skills/x/evals/y.json', 3, 'await expect')).toBe('skills/x/evals/y.json eval 3 await expect');
  });
});

describe('the preconditions — never exit 0 for "nothing checked"', () => {
  it('names three distinct exit codes, with 1 and 2 kept apart', () => {
    expect(EXIT_CODES).toEqual({ verified: 0, tokensUntaught: 1, couldNotRun: 2 });
  });

  it('refuses a tree with no bundle at all', () => {
    withTree(
      (write) => write('skills/fixture/guides/a.md', 'prose\n'),
      (root) => {
        expect(analyze({ root, baseline: new Set<string>() }).preconditions.map((p: { reason: string }) => p.reason)).toContain(
          'no-bundles',
        );
      },
    );
  });

  it('refuses a bundle whose evals assert no must_contain token', () => {
    withTree(
      (write) => {
        write('skills/fixture/guides/a.md', 'prose\n');
        write('skills/fixture/evals/a.json', evalDoc({ must_contain: [], must_not_contain: [] }));
      },
      (root) => {
        expect(analyze({ root, baseline: new Set<string>() }).preconditions.map((p: { reason: string }) => p.reason)).toContain(
          'empty-population',
        );
      },
    );
  });

  it('refuses a bundle with eval files but no markdown corpus', () => {
    withTree(
      (write) => write('skills/fixture/evals/a.json', evalDoc({ must_contain: ['x'], must_not_contain: [] })),
      (root) => {
        expect(analyze({ root, baseline: new Set<string>() }).preconditions.map((p: { reason: string }) => p.reason)).toContain(
          'no-guides',
        );
      },
    );
  });

  it('refuses an eval file that does not parse, rather than greening over the rest', () => {
    withTree(
      (write) => {
        write('skills/fixture/guides/a.md', 'taughtToken\n');
        write('skills/fixture/evals/good.json', evalDoc({ must_contain: ['taughtToken'], must_not_contain: [] }));
        write('skills/fixture/evals/bad.json', '{ "evals": [ }');
      },
      (root) => {
        const r = analyze({ root, baseline: new Set<string>() });
        expect(r.preconditions.map((p: { reason: string }) => p.reason)).toContain('unparseable');
      },
    );
  });
});

describe('must_contain_any — the runner\'s any-of form', () => {
  /**
   * `packages/qa/scenarios/src/skill-evals/cases.ts` (`anyOfProblem`) grades
   * groups each met by any one token. This gate refuses the same shapes, needs
   * EVERY member taught (any one passes an answer), and does not count a
   * groups-only case as asserting nothing.
   */
  const run = (assertions: unknown) =>
    withTree(
      (write) => {
        write('skills/fixture/SKILL.md', 'Approve with ai:approve from a signed-in session.\n');
        write('skills/fixture/evals/a.json', evalDoc(assertions, 6));
      },
      (root) => analyze({ root, baseline: new Set() }),
    );

  it('refuses each shape the runner refuses, and passes the well-formed one', () => {
    const reasons = (v: unknown) => run({ must_contain_any: v }).shapeFindings.map((f: { reason: string }) => f.reason);
    expect(reasons('ai:approve')).toEqual(['not-an-array']);
    expect(reasons(['ai:approve'])).toEqual(['bad-group']);
    expect(reasons([[]])).toEqual(['empty-group']);
    expect(reasons([['ai:approve', '']])).toEqual(['bad-token']);
    expect(reasons([['ai:approve', 'signed-in session']])).toEqual([]);
  });

  it('scores every member and reds the one the bundle never says, keyed by its group', () => {
    const r = run({ must_contain_any: [['ai:approve', 'signed-in session', 'neverTaught']] });
    expect(r.rows.map((x: { key: string }) => x.key)).toEqual([
      'skills/fixture/evals/a.json eval 6 must_contain_any[0] ai:approve',
      'skills/fixture/evals/a.json eval 6 must_contain_any[0] signed-in session',
      'skills/fixture/evals/a.json eval 6 must_contain_any[0] neverTaught',
    ]);
    expect(r.red.map((x: { key: string }) => x.key)).toEqual(['skills/fixture/evals/a.json eval 6 must_contain_any[0] neverTaught']);
  });

  it('keeps a must_contain key unchanged and gives a member its group', () => {
    expect(rowKey('skills/x/evals/y.json', 6, 'refused')).toBe('skills/x/evals/y.json eval 6 refused');
    expect(rowKey('skills/x/evals/y.json', 6, 'refused', 0)).toBe('skills/x/evals/y.json eval 6 must_contain_any[0] refused');
  });

  it('does not count a groups-only case under the EMPTY tally, nor refuse it as an empty population', () => {
    const r = run({ must_contain_any: [['ai:approve']], must_not_contain: ['pendingActions.approve('] });
    expect(r.bundles[0].emptyMustContain).toBe(0);
    expect(r.preconditions).toEqual([]);
  });
});

describe('the real corpus', () => {
  it('is non-empty and green under the chosen oracle', () => {
    // The starting population objectui#7461 asked to be stated. If this ever
    // reads zero, the gate has stopped finding the corpus rather than started
    // agreeing with it.
    const r = analyze({ root: repoRoot });
    expect(r.preconditions).toEqual([]);
    expect(r.bundles.map((b: { rel: string }) => b.rel)).toEqual(['skills/objectui']);
    expect(r.rows.length).toBeGreaterThan(100);
    expect(r.shapeFindings).toEqual([]);
    expect(r.fresh).toEqual([]);
    expect(r.stale).toEqual([]);
    // The catalog read for forbids-own-answer, held non-empty on the same
    // ground: a walk that stopped finding the other bundles reads zero and
    // would leave `shapeFindings` empty for the wrong reason.
    expect(r.catalog.length).toBeGreaterThan(0);
    expect(r.catalog.flatMap((b: { evalFiles: string[] }) => b.evalFiles).length).toBeGreaterThan(0);
    expect(r.catalog.reduce((n: number, b: { evalCount: number }) => n + b.evalCount, 0)).toBeGreaterThan(0);
  });

  it('keeps the rejected oracle re-derivable rather than deleted', () => {
    // The comparison the header's decision rests on. It is computed on every
    // run, so `--measure` cannot drift from the gate.
    const r = analyze({ root: repoRoot });
    expect(r.redBundle).toEqual([]);
    expect(r.redPerGuide.length).toBeGreaterThan(0);
    const artefacts = r.redPerGuide.filter((x: { perGuideExists: boolean }) => !x.perGuideExists);
    expect(
      artefacts.length,
      'the per-guide oracle is not total over this corpus — that is the header\'s argument, and if ' +
        'it ever becomes total the decision deserves re-reading rather than silently holding',
    ).toBeGreaterThan(0);
  });
});

describe('forbids-own-answer over the rest of the published catalog', () => {
  // Monorepo-shaped trees: the scored bundle is `skills/objectui`, a second
  // bundle sits beside it, and the reader's root is the `ui` directory.
  const sibling = (mustNotContain: string[]) =>
    JSON.stringify({
      skill_name: 'other',
      evals: [
        {
          id: 7,
          prompt: 'p',
          expected_output: 'adds no fuzzy key',
          files: [],
          assertions: { must_contain: ['wordNoGuideSays'], must_not_contain: mustNotContain },
        },
        { id: 8, prompt: 'p', should_trigger: true },
      ],
    });
  const run = (files: Record<string, string>) =>
    withTree(
      (write) => {
        write('skills/objectui/guides/a.md', 'taughtToken\n');
        write('skills/objectui/evals/a.json', evalDoc({ must_contain: ['taughtToken'], must_not_contain: [] }));
        for (const [rel, contents] of Object.entries(files)) write(rel, contents);
      },
      (dir) => analyze({ root: path.join(dir, 'ui'), baseline: new Set<string>() }),
    );

  it('refuses a case of a bundle the oracle does not score, and scores none of its tokens', () => {
    const result = run({ 'skills/other/evals/b.json': sibling(['fuzzy']) });
    expect(result.shapeFindings).toEqual([
      expect.objectContaining({ site: 'skills/other/evals/b.json eval 7', reason: 'forbids-own-answer' }),
    ]);
    expect(result.red).toEqual([]);
    expect(result.rows.map((row) => row.evalPath)).toEqual(['skills/objectui/evals/a.json']);
    expect(result.catalog).toEqual([{ rel: 'skills/other', evalFiles: ['skills/other/evals/b.json'], evalCount: 2 }]);
  });

  it('passes the entry narrowed to what a wrong answer writes', () => {
    expect(run({ 'skills/other/evals/b.json': sibling(['fuzzy:']) }).shapeFindings).toEqual([]);
  });

  it('reads the top level of evals/ only, as the runner does', () => {
    const result = run({ 'skills/other/evals/b.json': sibling([]), 'skills/other/evals/files/c.json': sibling(['fuzzy']) });
    expect(result.shapeFindings).toEqual([]);
    expect(result.catalog[0].evalFiles).toEqual(['skills/other/evals/b.json']);
  });

  it('answers a precondition, never a pass, for an eval file that does not parse', () => {
    const result = run({ 'skills/other/evals/b.json': '{ "evals": [ }' });
    expect(result.preconditions).toEqual([expect.objectContaining({ site: 'skills/other/evals/b.json', reason: 'unparseable' })]);
  });

  it('skips a bundle named in `covered`, so no case is reported twice', () =>
    withTree(
      (write) => write('skills/other/evals/b.json', sibling(['fuzzy'])),
      (dir) => {
        expect(scanCatalogOwnAnswer({ root: dir }).findings).toHaveLength(1);
        expect(scanCatalogOwnAnswer({ root: dir, covered: new Set(['skills/other']) })).toEqual({ bundles: [], findings: [], preconditions: [] });
      },
    ));

  it('judges one case: the entries its expected_output contains, none on a malformed case', () => {
    expect(ownAnswerHits({ expected_output: 'no fuzzy key', assertions: { must_not_contain: ['fuzzy', 'fuzzy:', 7, ''] } })).toEqual(['fuzzy']);
    expect(ownAnswerHits({ assertions: { must_not_contain: ['x'] } })).toEqual([]);
    expect(ownAnswerHits({ expected_output: 'x', assertions: { must_not_contain: 'x' } })).toEqual([]);
    expect(ownAnswerHits(null)).toEqual([]);
  });
});

describe('wiring — the gate is reachable by name, classified and documented', () => {
  const SCRIPT = 'scripts/check-skill-eval-tokens.mjs';

  // Retired with objectstack#25712: `has a workflow that gates pull requests,
  // not just pushes`, `runs the self-test too — a probe nobody runs is a probe
  // that passes`, `installs nothing — the criterion is text in the checkout`,
  // `runs it in NO path-filtered workflow — the scan surface is entirely
  // markdown and JSON`, `has exactly one home`, and `does not run a NEIGHBOUR
  // gate from this workflow`. Each read objectui's `repo-gates.yml`, this
  // gate's only home, and that file runs nowhere under the monorepo: GitHub
  // runs the root `.github/workflows/` alone, and no workflow there runs this
  // gate. objectstack#25880 ports the `repo-gates.yml` gates (row 24 of the
  // objectstack#25697 workflow roster) into the root `Lint UI` job and brings
  // these pins back against that job, by path. The classification case keeps
  // its `dependabot-merge-gate.mjs` half and drops the step name it read from
  // the workflow, for the same reason.

  it('is exposed as a root package script', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    expect(pkg.scripts['check:skill-eval-tokens']).toBe(`node ${SCRIPT}`);
  });

  it('is classified as a blocking context rather than defaulting into silence', () => {
    // Since objectui#12214 the check reports as a step of the ONE `Repo Gates`
    // context, which is the name the classification and the floor read.
    const gate = fs.readFileSync(path.join(repoRoot, 'scripts/dependabot-merge-gate.mjs'), 'utf8');
    expect(gate).toContain("'Repo Gates'");
  });

  // `has a section on the CI page, named by heading` retired with
  // objectstack#26944, which deleted that page.
});
