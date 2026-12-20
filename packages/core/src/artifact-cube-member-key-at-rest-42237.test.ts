// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A cube member key that is not an identifier is refused at LOAD, not only at
 * publish: the key rule on `CubeSchema.measures` / `CubeSchema.dimensions` is
 * not one of `AT_REST_TOLERATED_RULES`, so the `at-rest` posture refuses the
 * entry, and one refused entry refuses the whole artifact (maintainer ruling
 * record 7878371012, answer A to both questions: such a key is refused, and an
 * already-installed artifact carrying one is refused at load). The upgrade text
 * of the ADR-0087 D3 entry `cube-member-key-identifier-required` says the same:
 * republish with identifier keys before the host moves.
 *
 * The CONTROL is the same artifact with identifier keys, which loads under the
 * same posture with no finding.
 */

import { describe, it, expect } from 'vitest';
import { AT_REST_TOLERATED_RULES } from '@objectstack/spec/automation';
import { resolveArtifactPackageEntries, type ArtifactPackageError } from './artifact-packages';

const COUNT_MEASURE = { label: 'Rows', type: 'count', sql: '*' };
const STAGE_DIMENSION = { label: 'Stage', type: 'string', sql: 'stage' };

const pipelineCube = (measureKey: string, dimensionKey: string) => ({
  name: 'pipeline_cube',
  sql: 'opportunity',
  measures: { [measureKey]: COUNT_MEASURE },
  dimensions: { [dimensionKey]: STAGE_DIMENSION },
});

const artifact = (cube: unknown) => ({
  packages: [
    { manifest: { id: 'com.example.core', name: 'Core', version: '1.0.0', type: 'app' } },
    { manifest: { id: 'com.example.analytics', name: 'Analytics', version: '1.0.0', type: 'app', analyticsCubes: [cube] } },
  ],
});

function atRestRefusal(input: unknown): ArtifactPackageError | undefined {
  try {
    resolveArtifactPackageEntries(input, { posture: 'at-rest' });
    return undefined;
  } catch (err) {
    return err as ArtifactPackageError;
  }
}

describe('a cube member key that is not an identifier: refused at load under the at-rest posture', () => {
  it('the key rule is not one of the at-rest tolerated rules', () => {
    expect(AT_REST_TOLERATED_RULES).not.toContain('cube-member-key-identifier-required');
  });

  it.each([
    ['a measure key', 'Total Amount', 'stage', 'manifest.analyticsCubes.0.measures.Total Amount'],
    ['a dimension key', 'deal_count', 'Total Amount', 'manifest.analyticsCubes.0.dimensions.Total Amount'],
  ])('%s with a space refuses the whole artifact with INVALID_ARTIFACT_PACKAGE_ENTRY / 422 at packages[1]', (_label, measureKey, dimensionKey, path) => {
    const refused = atRestRefusal(artifact(pipelineCube(measureKey, dimensionKey)));
    expect(refused).toBeInstanceOf(Error);
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    expect(refused?.message).toContain('`packages[1]`');
    expect(refused?.message).toContain(path);
  });

  it('CONTROL: the same artifact with identifier keys loads at rest, every package, with no finding', () => {
    const input = artifact(pipelineCube('deal_count', 'stage'));
    const entries = resolveArtifactPackageEntries(input, { posture: 'at-rest' });
    expect(entries.map((e) => (e.manifest as { id: string }).id)).toEqual(['com.example.core', 'com.example.analytics']);
    expect(entries[1].manifest).toBe(input.packages[1].manifest);
    expect(entries.every((e) => !('findings' in e))).toBe(true);
  });
});
