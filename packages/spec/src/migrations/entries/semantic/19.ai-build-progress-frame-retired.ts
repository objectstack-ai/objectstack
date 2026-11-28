// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #37753 — the D3 entry of the build-progress frame's retirement (ADR-0049
// enforce-or-remove). No D2 conversion: the frame was a stream payload a
// host's agent loop emitted and a chat panel read, never authored metadata,
// so no source or stored row carries it. The family is the two defs
// (`ai/BuildProgressFrame`, `ai/BuildProgressPhase`), both in
// RETIRED_DEFS_BY_MAJOR[19], and the module's two constants,
// `BUILD_PROGRESS_PHASES` and `BUILD_PROGRESS_FRAME_TYPE`.
export const entry: SemanticMigration = {
  id: 'ai-build-progress-frame-retired',
  surface:
    'Host code that imports `BuildProgressFrameSchema`, `BuildProgressPhaseSchema`, `BuildProgressFrame`, '
    + '`BuildProgressPhase`, `BUILD_PROGRESS_PHASES` or `BUILD_PROGRESS_FRAME_TYPE` from `@objectstack/spec/ai`',
  replacement:
    'none: delete the import and the code that emits or reads a `data-build-progress` stream part. A host that '
    + 'still wants to stream its own progress part passes any `data-` part name to `ctx.onProgress` and owns '
    + 'the payload shape it sends.',
  reason:
    'The module declared the payload of the `data-build-progress` frame for the build chat. Its only reader, '
    + 'the console build panel, was removed with the build chat front end, and its producer, the cloud build '
    + 'loop, was removed with it. Nothing parsed the frame any more, so the exported schemas read as a '
    + 'capability that no longer exists. They are removed whole; a lingering import no longer compiles, which '
    + 'is where the upgrader meets the change.',
  acceptanceCriteria:
    'No code imports any of the six names from `@objectstack/spec`, no code emits or reads a '
    + '`data-build-progress` part it expects the platform to draw, and the project type-checks.',
};
