// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of answers, not of any key: ADR-0153 D11 lets a pull job be
// stored at run time, one per (package, name), so `job` joins
// PACKAGE_SLOTTED_METADATA_TYPES and PACKAGE_SCOPED_READ_TYPES (it was in
// PACKAGE_SCOPED_TYPES already). No key is added, removed or re-shaped, so no
// tombstone and no D2 conversion: which holder a caller meant is the caller's
// judgement. Scheduling is not touched: it never reads a job by its bare name.
// No relevance question: the refusals turn on what two installed packages hold,
// which no question over one stack can name.
export const entry: SemanticMigration = {
  id: 'job-package-scoped-name',
  surface:
    'A job (metadata type job) name that two packages hold, whether the packages ship the job or store it: GET and DELETE /api/v1/meta/job/NAME, and its '
    + '/layers, /published, /history, /diff and /rollback, with no package; the metadata service\'s in-process reads and removals of '
    + 'type job by name with no package, and the engine registry\'s by-name read; an in-process by-name read of a '
    + 'job that names the reader\'s own package; and a sys_metadata row of type '
    + 'job that the database loader wrote before this release (package_id empty)',
  replacement:
    'Name the holder: over REST add ?package=ID; in process pass the package (packageId). A reader that '
    + 'names its own package declares its dependency on the package that holds the job, or names that holder. A legacy loader row '
    + 'binds to the package its body names on that package\'s next save, or at once through '
    + 'migrateDatabaseLoaderRowPackages from @objectstack/metadata/migrations, which is safe to run any number '
    + 'of times and leaves a row whose body names no package as it is.',
  reason:
    'Before this release the metadata service kept one job per name, the one registered last, and a by-name read '
    + 'served the first match when two packages shipped the name. Each package\'s job now has its own (package, '
    + 'name) slot, because a pull job may be stored at run time and two packages may each hold one of a name, '
    + 'with a schedule each. A caller naming no package cannot be answered one of them, so it is refused 409 '
    + 'RESOURCE_CONFLICT naming both holders. A job only disabled packages hold is no longer answered to an '
    + 'in-process by-name read, as the REST read did not answer it before. A list answers each package\'s job. '
    + 'An in-process reader that names its own package is answered its own job, else the one holder in its declared '
    + 'dependencies, and is refused 409 for a job held only outside them, which it was served before. '
    + 'A read naming no package answers exactly as before where one enabled package holds the name, and both '
    + 'packages\' jobs keep running: the scheduler never reads a job by its bare name.',
  acceptanceCriteria:
    'For every job name two of the deployment\'s packages hold, GET /api/v1/meta/job/NAME?package=ID answers 200 '
    + 'for each holder, and every caller that reads or removes the job by name names the package. After '
    + 'migrateDatabaseLoaderRowPackages, its result lists no job row left as slot-taken or update-failed.',
};
