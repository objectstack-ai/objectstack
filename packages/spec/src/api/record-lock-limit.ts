// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page lock read's size limit, as a plain value; the request shape that
 * enforces it is `./record-lock.zod.ts`.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The most record ids one `POST /api/v1/data/{object}/locks` request carries.
 * A longer list is refused whole (`400 VALIDATION_ERROR`), never truncated. The
 * same bound as the approvals-family page read.
 *
 * Exported so the server that enforces it and the client that splits by it
 * read the one number. Declared in a module `./record-lock.zod.ts` imports, so
 * it is bound before the schema factory runs.
 */
export const RECORD_LOCKS_MAX_RECORD_IDS = 200;
