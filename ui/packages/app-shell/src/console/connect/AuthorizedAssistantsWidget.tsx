// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The signed-in person's own authorized AI assistants, each with its
 * confirm-first Revoke — the SDUI widget `auth:authorized-assistants`, the body
 * of the Account → Security → Authorized AI Assistants page that
 * `@objectstack/plugin-auth` ships (`authorized-assistants-ui.ts`).
 *
 * That page is served whether or not MCP is on, so a person can take back a
 * grant after an administrator switches MCP off (objectstack#39905); the
 * Connect an AI Assistant page, which lists the same grants, leaves with MCP.
 * Both draw the one list: `AuthorizedAssistantsSection` with no `forUserId`,
 * reading `oauth.authorizedClients.list()` and withdrawing through
 * `withdraw(id)`, both keyed by the session's own person.
 *
 * It takes no props and reads nothing off the node (the registration discards
 * it), so its spec row (`ComponentPropsMap['auth:authorized-assistants']`)
 * accepts only an empty `properties` bag, as does its `@object-ui/types` arm.
 * Its strings are the lazy `developer` namespace's, so the body renders under
 * `DeveloperNamespaceGate`.
 */

import { Card, CardContent } from '@object-ui/components';
import { ComponentRegistry } from '@object-ui/core';
import { AuthorizedAssistantsSection } from './AuthorizedAccessList.js';
import { DeveloperNamespaceGate } from './DeveloperNamespaceGate.js';

export function OwnAuthorizedAssistants() {
  return (
    <DeveloperNamespaceGate>
      <Card>
        <CardContent className="space-y-3 pt-4">
          <AuthorizedAssistantsSection />
        </CardContent>
      </Card>
    </DeveloperNamespaceGate>
  );
}

// SDUI registration — the metadata page shipped by @objectstack/plugin-auth
// references this widget by type. Registered under the `auth` namespace with no
// bare fallback, so the one key is `auth:authorized-assistants`: the spelling
// the page authors, and the one literal its `@object-ui/types` arm
// (`AuthAuthorizedAssistantsSchema`) claims.
ComponentRegistry.register('authorized-assistants', () => <OwnAuthorizedAssistants />, {
  namespace: 'auth',
  skipFallback: true,
  label: 'Authorized AI Assistants',
  category: 'plugin',
  inputs: [],
});
