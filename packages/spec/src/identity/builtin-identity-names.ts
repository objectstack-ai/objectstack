// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reserved built-in identity names of ADR-0068 D2, as plain values. The
 * user-context contract they project into (`current_user.positions`) is
 * `./eval-user.zod.ts`.
 *
 * Zod-free, so a browser's first load reads them without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

// ==========================================
// Built-in identity role names (ADR-0068 D2)
// ==========================================

/**
 * Platform operator (SaaS admin). NOT a tenant user role.
 * Unscoped (`org_id = null`); source of truth = unscoped
 * `sys_user_permission_set` -> `admin_full_access`.
 */
export const BUILTIN_IDENTITY_PLATFORM_ADMIN = 'platform_admin';
/** Organization owner within a tenant. Source: `sys_member.role = owner`. */
export const BUILTIN_IDENTITY_ORG_OWNER = 'org_owner';
/** Organization administrator within a tenant. Source: `sys_member.role = admin`. */
export const BUILTIN_IDENTITY_ORG_ADMIN = 'org_admin';
/** Organization member within a tenant. Source: `sys_member.role = member`. */
export const BUILTIN_IDENTITY_ORG_MEMBER = 'org_member';

/**
 * External member of a tenant: a portal user admitted to the organization who
 * reaches its data only through explicit grants. Source:
 * `sys_member.role = external` (ruling of record 6355206139). Holding it
 * withholds the `everyone` audience anchor; see `MEMBERSHIP_ROLE_EXTERNAL`.
 */
export const BUILTIN_IDENTITY_ORG_EXTERNAL = 'org_external';

/**
 * The reserved, framework-seeded role names (ADR-0068 D2). These are a
 * normalized **projection** into `current_user.positions`; their sources of truth
 * (membership rows, the unscoped admin link) are never changed by the projection.
 */
export const BUILTIN_IDENTITY_NAMES = [
  BUILTIN_IDENTITY_PLATFORM_ADMIN,
  BUILTIN_IDENTITY_ORG_OWNER,
  BUILTIN_IDENTITY_ORG_ADMIN,
  BUILTIN_IDENTITY_ORG_MEMBER,
  BUILTIN_IDENTITY_ORG_EXTERNAL,
] as const;

export type BuiltinIdentityName = (typeof BUILTIN_IDENTITY_NAMES)[number];
