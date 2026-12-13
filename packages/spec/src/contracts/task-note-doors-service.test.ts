// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#40893] `ITaskNoteDoorsService.handleTaskNoteDoor`: the task and note
// delete doors, declared on the `task-notes` slot's contract
// transport-neutrally, so the runtime dispatcher can reach them on a kernel with
// no `http.server`.
//
// Type-level pins, the shape `comment-doors-service.test.ts` uses: the member is
// OPTIONAL, at the web-standard `(request: Request) => Promise<Response>`
// shape, the barrel exports the same contract, and the `task-notes` slot is
// typed by it. The aliases are exported so TS6196 does not flag them as unused;
// `check:test-typecheck` compiles this file.

import { describe, it, expect } from 'vitest';
import type { ITaskNoteDoorsService } from './task-note-doors-service';
import type { ITaskNoteDoorsService as FromBarrel, ServiceSlotContract } from './index';

type Eq<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;

type HandleTaskNoteDoor = NonNullable<ITaskNoteDoorsService['handleTaskNoteDoor']>;

/** Optional: a service may omit it. A required member turns this alias red. */
export type TaskNoteDoorIsOptional = Assert<
  {} extends Pick<ITaskNoteDoorsService, 'handleTaskNoteDoor'> ? true : false
>;

/** One web-standard `Request` in: the whole input, with no execution context beside it. */
export type TaskNoteDoorTakesOneRequest = Assert<Eq<Parameters<HandleTaskNoteDoor>, [request: Request]>>;

/** A web-standard `Response` out, asynchronously. */
export type TaskNoteDoorAnswersAResponse = Assert<Eq<ReturnType<HandleTaskNoteDoor>, Promise<Response>>>;

/** The barrel (`@objectstack/spec/contracts`) exports this contract, not a look-alike. */
export type BarrelExportsTheContract = Assert<Eq<FromBarrel, ITaskNoteDoorsService>>;

/** The `task-notes` slot is typed by this contract, so the dispatcher's probe is typed. */
export type TaskNotesSlotIsTheContract = Assert<Eq<ServiceSlotContract<'task-notes'>, ITaskNoteDoorsService>>;

describe('ITaskNoteDoorsService.handleTaskNoteDoor: the task and note doors, declared transport-neutrally', () => {
  it('is optional: a service object without it still satisfies ITaskNoteDoorsService', () => {
    const service: ITaskNoteDoorsService = {};

    expect(service.handleTaskNoteDoor).toBeUndefined();
  });
});
