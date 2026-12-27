// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * fleet-write-service/worker — the Worker's entry. The runtime reads every export of this module as a handler and
 * refuses to start on any other kind, so it exports the handler and the writer's class alone. `receive.mjs` holds the
 * service.
 */

import { handle } from './receive.mjs';

export { FleetWriter } from './writer.mjs';

export default { fetch: (request, env) => handle(request, env) };
