/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createContext } from 'react';
import type { PermissionAction, PermissionCheckResult, FieldLevelPermission } from '@object-ui/types';

export interface PermissionContextValue {
  /** Check if action is allowed on object */
  check: (object: string, action: PermissionAction, record?: Record<string, unknown>) => PermissionCheckResult;
  /**
   * Check field-level permissions.
   *
   * `write` asks whether the caller may change the field on an existing record
   * (the server's update rule); `create` whether they may set it on a new one
   * (its insert rule, objectui#12082). The two differ only for a field the
   * permission set does not mention: the server's field step lets it through
   * and object admission decides — `allowEdit` on an update, `allowCreate` on
   * an insert. An explicit field-level entry answers both the same way.
   *
   * `write` is the server's whole update rule, so for the record's owner field
   * (`SystemFieldName.OWNER_ID`) it also needs the transfer grant — the server
   * refuses an update that writes the owner without it (objectui#12103).
   */
  checkField: (object: string, field: string, action: 'read' | 'write' | 'create') => boolean;
  /** Get field permissions for an object */
  getFieldPermissions: (object: string) => FieldLevelPermission[];
  /** Get row filter for an object */
  getRowFilter: (object: string) => string | undefined;
  /**
   * [objectstack#3391] Server-resolved effective API operation set for an object (from
   * `/me/permissions` `apiOperations`), or `undefined` when the object carries
   * no effective set (unrestricted object / old backend / no provider). The UI
   * intersects this with its CRUD affordances (`resolveCrudAffordances`), never
   * reading the raw `apiMethods`. `undefined` → callers keep current behavior.
   */
  getObjectApiOperations: (object: string) => string[] | undefined;
  /** Current user roles */
  roles: string[];
  /**
   * [objectui#5683] The acting user's id, from `/me/permissions` (`userId`) —
   * or `null` when the mounted provider has no backend answer to give (the
   * role-based `PermissionProvider`, no provider at all, or an anonymous
   * session). `null` means "unknown", and consumers must fall back to
   * server-side behavior rather than substituting any other identity — the
   * create-form `current_user` default seeding leaves the field empty and the
   * key omitted, which is exactly the case the engine resolves at insert.
   */
  userId: string | null;
  /**
   * [ADR-0066] System capabilities held by the user (union of permission-set
   * `systemPermissions`), when the backend actually reports them.
   *
   * [objectui#4656] `undefined` means no answer was ever reported — a backend
   * predating ADR-0066 (the `/me/permissions` response omits the field
   * entirely), or no permission provider mounted at all — and is NOT the same
   * as a genuinely empty grant (`[]`, "reported, holds nothing"). A provider
   * that cannot tell the two apart must not collapse them into the same
   * value: doing so is exactly what silently stripped capability-gated UI
   * from every admin on a non-reporting deployment. Callers that need the raw
   * signal (rather than a specific capability check) read this directly;
   * `hasCapabilities` below already resolves the right verdict for either
   * case, so most callers never need to.
   */
  systemPermissions: string[] | undefined;
  /**
   * [ADR-0066] True when the user holds ALL of `required` capabilities.
   *
   * [objectui#4656] Fails OPEN (`true`) when `systemPermissions` is
   * `undefined` — an unreported answer is not a denial, the server still
   * enforces the capability regardless of what the UI shows, and hiding a
   * permitted user's UI on missing client data is the worse failure. This is
   * the same doctrine `useCapabilityGate` (`@object-ui/react`) already states
   * for the ADR-0066 D4 action gate (framework#3923), centralized here so
   * every `hasCapabilities` call site gets it for free instead of
   * re-deriving a "treat an empty set as unreported" heuristic locally. A
   * REPORTED empty array gates strictly: "holds nothing" is a real,
   * enforceable answer and must not be read as "unknown".
   */
  hasCapabilities: (required: string[]) => boolean;
  /**
   * [objectui#4421] The `objects` map of the `/auth/me/permissions` response
   * this provider holds — object name → the server-resolved effective object
   * permission — handed on VERBATIM, or `undefined` when the provider holds no
   * such response: `MePermissionsProvider` before its first answer, the
   * role-based `PermissionProvider` (it resolves roles from config and has no
   * server payload), or no provider at all.
   *
   * It is DATA for the predicate binding `current_user.can(object, verb)`,
   * which `@objectstack/formula` answers from exactly this map, and nothing
   * else. It is not a verdict: a consumer asking "may the caller do X" calls
   * `check` / `can`. `undefined` and `{}` are different answers — "no payload"
   * versus "a payload that grants nothing" — and must not be collapsed into
   * each other (the same absent-vs-empty rule `systemPermissions` follows).
   *
   * Pair it with `isLoaded`: while `isLoaded` is false a refetching provider
   * can still hold its previous map here, and the predicate binding does not
   * answer from it (see app-shell's `useExpressionPermissions`).
   */
  effectiveObjects?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /**
   * [objectstack#28508] Whether the caller's organization has at least one
   * ownership queue, declared or a `sys_queue` row: the server resolves it and
   * `/auth/me/permissions` serves it as `hasAnyQueue`, handed on here verbatim.
   * It names no queue.
   *
   * `undefined` means no answer: `MePermissionsProvider` before its first
   * answer or for an anonymous session, the role-based `PermissionProvider`,
   * or no provider at all. A consumer reads only `=== true` as "there is a
   * queue": an unknown answer cannot show one exists (the list's "In a queue"
   * toggle stays hidden on it, objectstack#28428).
   */
  hasAnyQueue?: boolean;
  /**
   * [objectstack#34602, objectstack#40241] The objects, by name, on which an
   * active assignment rule of the caller's organization or of an installed
   * package routes new records into a queue. The answer comes from assignment
   * rules only: an object whose records are only moved into a queue by hand,
   * with no such rule, is not listed. The server resolves it and
   * `/auth/me/permissions` serves it as `objectsUsingQueues`, handed on here
   * verbatim. It names no queue.
   *
   * `undefined` means no answer, exactly as for {@link hasAnyQueue}. A consumer
   * reads only membership in a present list as "this object uses queues": an
   * unknown answer cannot show one does (the list's "In a queue" toggle stays
   * hidden on it).
   */
  objectsUsingQueues?: readonly string[];
  /**
   * [objectstack#44083] Whether the caller's organization has two or more
   * business units of kind company, so that a record's company tells something.
   * The server resolves it and `/auth/me/permissions` serves it as
   * `hasSeveralCompanies`, handed on here verbatim. It names no company.
   *
   * `undefined` means no answer, exactly as for {@link hasAnyQueue}, and from a
   * server older than the key. A consumer reads only `=== true`. ⛔ Never a
   * permission: it decides whether the company is shown, nothing else.
   */
  hasSeveralCompanies?: boolean;
  /**
   * [objectstack#46121] Whether the caller's organization keeps people who only
   * view a record from downloading its files. The server resolves it and
   * `/auth/me/permissions` serves it as `fileDownloadsRestricted`, handed on
   * here verbatim.
   *
   * `undefined` means it does not, or no answer. `true` refuses nothing by
   * itself: the answer is each file's own, so a consumer then asks the file's
   * download door before it offers a download.
   */
  fileDownloadsRestricted?: boolean;
  /**
   * [objectstack#46319] Whether the caller's organization lets whoever may read
   * a file download a watermarked copy of it. `/auth/me/permissions` serves it
   * as `watermarkedCopiesOffered`, handed on here verbatim. `undefined` means it
   * does not, or no answer. A consumer reads only `=== true`; the storage door
   * decides every download itself.
   */
  watermarkedCopiesOffered?: boolean;
  /**
   * The caller's merged app tab values, keyed by app name — the
   * `tabPermissions` map of the `/auth/me/permissions` response, handed on
   * VERBATIM. The server merges every held set by rank, highest wins
   * (`hidden` < `default_off` < `visible` < `default_on`); an app a held set
   * marks `default_on` is the caller's first-landing app (the maintainer's
   * ruling on #39408 item 2, option D), which the
   * console's desktop landing and its Home affordances read from here.
   *
   * `undefined` means no answer, and is NOT the same as `{}` ("reported, no
   * app named") — the absent-vs-empty rule `systemPermissions` follows:
   * `MePermissionsProvider` before its first answer, for an anonymous session
   * or on a server that omits the key, the role-based `PermissionProvider`, or
   * no provider at all. A reader with no answer skips the `default_on` step;
   * it never invents one.
   */
  tabPermissions?: Readonly<Record<string, 'visible' | 'hidden' | 'default_on' | 'default_off'>>;
  /** Whether permissions are loaded */
  isLoaded: boolean;
}

export const PermCtx = createContext<PermissionContextValue | null>(null);
PermCtx.displayName = 'PermissionContext';
