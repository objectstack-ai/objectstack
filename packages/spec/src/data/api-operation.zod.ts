// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

import { API_OPERATION_ORDER } from './api-operation-vocabulary';

/**
 * Zod schema for `ApiOperation` (`./api-operation-vocabulary.ts`) — response-side surfaces that carry an
 * effective operation set (e.g. `EffectiveObjectPermissionSchema.apiOperations`)
 * validate against THIS, never against the authored `ApiMethod` enum.
 *
 * Declared apart from the object schema (#42813): `../security/permission.zod.ts`
 * reads nothing else of it, and the console parses its permission answer before
 * the first screen, so an import of `./object.zod.ts` there put the object,
 * field, action and view schemas in front of every page.
 */
export const ApiOperationSchema = z.enum(API_OPERATION_ORDER);
