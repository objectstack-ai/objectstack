// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The verified builds under `docs/qa/scenarios/builds/` (the scenarios README,
 * Verified builds): each `<id>.json` is the build the ask rounds install for
 * card `<id>`, and its `<id>.provenance.json` names what it was verified
 * against. These pins keep the two from drifting apart without a PR saying so:
 *
 * - the provenance's `sha256` is the build file's own, so a hand edit of the
 *   build carries an `amended` entry naming the sha256 it replaced;
 * - its `cardSha256` is the card file in the tree now, so a card edit re-reads
 *   the build against the new card in the same PR (re-pin with an `amended`
 *   entry when the Build reading is unchanged, else a new build);
 * - the build's protocol range admits the protocol this tree ships, or the
 *   install the round starts with is refused (`OS_PROTOCOL_INCOMPATIBLE`);
 * - the build passes every Build check of this tree's scorer, and its
 *   provenance's `scored` names the runner revision that reading was taken at,
 *   so a scorer change that refuses the build fails here, in the PR that makes
 *   it, instead of leaving a "verified" build the gate refuses (#37917).
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { checkProtocolCompat } from '@objectstack/metadata-core';
import { PROTOCOL_VERSION } from '@objectstack/spec/kernel';

import { formatRefusal, loadScenarios, readCapabilityAreas, type LoadedScenario } from '../src/index.js';
import { namespacedScenario } from '../src/runner/namespace.js';
import { rollupSourceCharges } from '../src/runner/orchestrate.js';
import { scoreCardArtifact } from '../src/score/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENARIOS_DIR = resolve(HERE, '../../../../docs/qa/scenarios');
const BUILDS_DIR = join(SCENARIOS_DIR, 'builds');
const AREAS_DIR = resolve(HERE, '../../../../docs/qa/platform-checklist/areas');

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

const builds = readdirSync(BUILDS_DIR)
  .filter((name) => name.endsWith('.json') && !name.endsWith('.provenance.json'))
  .sort()
  .map((name) => name.slice(0, -'.json'.length));

interface Provenance {
  card?: unknown;
  cardSha256?: unknown;
  build?: unknown;
  sha256?: unknown;
  amended?: Array<{ on?: unknown; card?: unknown; what?: unknown; why?: unknown }>;
  scored?: { runner?: unknown; on?: unknown; build?: unknown };
}

const loaded = () => loadScenarios(SCENARIOS_DIR, { areas: readCapabilityAreas(AREAS_DIR), library: 'open' });

describe('verified builds — each build matches its provenance and its card', () => {
  it('the directory holds a build for every dataset card, and every build is of a card', () => {
    const { cards, refusals } = loaded();
    expect(refusals.map(formatRefusal)).toEqual([]);
    const datasetCards = cards
      .filter((c) => (c.card.run.datasetQuestions ?? []).length > 0)
      .map((c) => c.card.id)
      .sort();
    expect(datasetCards.length).toBeGreaterThan(0);
    // Every dataset card has one: the ask round installs it. A card with no dataset questions may have one
    // too (capex_approval's, verified for its approvals.* Build checks), but no build names a card that is gone.
    expect(datasetCards.filter((id) => !builds.includes(id))).toEqual([]);
    const cardIds = new Set(cards.map((c) => c.card.id));
    expect(builds.filter((id) => !cardIds.has(id))).toEqual([]);
  });

  describe.each(builds)('%s', (id) => {
    const buildFile = join(BUILDS_DIR, `${id}.json`);
    const provenanceFile = join(BUILDS_DIR, `${id}.provenance.json`);
    const cardFile = join(SCENARIOS_DIR, `${id}.json`);
    const provenance = (): Provenance => JSON.parse(readFileSync(provenanceFile, 'utf8')) as Provenance;

    it('has a provenance beside it that names this build and this card', () => {
      expect(existsSync(provenanceFile), `${id}.provenance.json is missing`).toBe(true);
      expect(existsSync(cardFile), `no card ${id}.json beside builds/`).toBe(true);
      expect(provenance().card).toBe(id);
      expect(provenance().build).toBe(`${id}.json`);
    });

    it("its provenance's sha256 is the build file's", () => {
      expect(
        sha256(buildFile),
        `builds/${id}.json changed without its provenance: a hand edit records an \`amended\` entry naming the sha256 it replaced, then moves \`sha256\``,
      ).toBe(provenance().sha256);
    });

    it("its provenance's cardSha256 is the card file in the tree", () => {
      expect(
        sha256(cardFile),
        `${id}.json changed since builds/${id}.json was verified: re-score the build against the new card; an unchanged Build reading re-pins \`cardSha256\` with an \`amended\` entry, a changed one needs a new build`,
      ).toBe(provenance().cardSha256);
    });

    it('each amended entry says when, under which card, what changed and why', () => {
      for (const entry of provenance().amended ?? []) {
        expect(entry.on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(entry.card).toMatch(/^objectstack-ai\/objectstack#\d+$/);
        expect(typeof entry.what === 'string' && entry.what.length > 0).toBe(true);
        expect(typeof entry.why === 'string' && entry.why.length > 0).toBe(true);
      }
    });

    it("it passes every Build check of this tree's scorer, and its provenance names the runner it was scored at", () => {
      // Scored as the runner scores it: against the namespaced card (`scoreInto`).
      const scenario = namespacedScenario(loaded().cards.find((c) => c.card.id === id) as LoadedScenario);
      const artifact: unknown = JSON.parse(readFileSync(buildFile, 'utf8'));
      const score = scoreCardArtifact(scenario, artifact);
      const failing = [
        ...score.expect.checks,
        ...score.tags.flatMap((t) => t.checks),
        ...score.agentActions,
        ...score.personaGrants,
        ...score.naming,
      ].filter((c) => !c.pass && c.notMeasured === undefined).map((c) => `${c.check}${c.detail ? ` (${c.detail})` : ''}`);
      const charges = rollupSourceCharges(scenario, artifact).map((c) => `${c.persona}: ${c.rollup}`);
      const { scored } = provenance();
      expect(
        { failing, charges },
        `builds/${id}.json reads Build ${score.passed}/${score.total} under this tree's scorer, but its provenance says ${JSON.stringify(scored)}: a scorer change that refuses a verified build re-scores it in the same PR — amend the build (an \`amended\` entry) when the platform moved under it, else rebuild it — and moves \`scored\``,
      ).toEqual({ failing: [], charges: [] });
      expect(scored?.runner).toMatch(/^[0-9a-f]{8,40}$/);
      expect(scored?.on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(scored?.build).toMatch(/^(\d+)\/\1$/);
    });

    it(`its protocol range admits this tree's protocol (${PROTOCOL_VERSION})`, () => {
      const artifact = JSON.parse(readFileSync(buildFile, 'utf8')) as { manifest?: Record<string, unknown> };
      const result = checkProtocolCompat(artifact.manifest ?? {}, PROTOCOL_VERSION);
      expect(result.status, `builds/${id}.json: the load-time handshake reads ${JSON.stringify(result)}`).toBe('ok');
    });
  });
});
