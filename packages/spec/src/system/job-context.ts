// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ctx` of a scheduled job's body: {@link JobContext}.
 *
 * Type-only: nothing in this module exists at run time.
 */

import type { BodyContext, BodyMailContext } from '../data/body-context';

/**
 * `ctx` of a job body. A job has no input, no caller and no record: it reads
 * and writes as the system, in the job's organization when it names one.
 */
export interface JobContext extends BodyContext, BodyMailContext {}
