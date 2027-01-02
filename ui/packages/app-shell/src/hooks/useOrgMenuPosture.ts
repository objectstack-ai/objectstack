/**
 * useOrgMenuPosture — which organization entries the avatar menu offers, read
 * from the deployment signals the server already serves on `GET /auth/config`
 * (objectstack-ai/objectstack#34591, ruling 6937513776):
 *
 * - `features.multiOrgEnabled` — the multi-organization capability flag. The
 *   server derives it from the effective tenancy posture (`false` on `single`,
 *   and on a degraded deployment that asked for isolation but has none), and
 *   the spec says the console offers creating, switching and leaving
 *   organizations only when it is on. It is default-on: absent reads as on.
 * - `features.cloudManaged` — the cloud's control plane runs this environment.
 *   Organizations live on the cloud there, so the built-in organization rows
 *   and the switcher yield; the cloud adds its own row through the existing
 *   `manifest.navigationContributions` path into the Account app's
 *   `grp_account_menu_organization`, never through a menu slot. Absent reads
 *   as not managed.
 * - `features.hostOrganizationMenu` — the host serves its own organization
 *   entries (objectstack#40089): a host option, never package metadata, for a
 *   host the cloud does not manage that still contributes its own row (the
 *   cloud control plane). The built-in rows and the switcher yield, as under
 *   `cloudManaged`. Absent reads as off.
 * - `features.tenancyPosture` — whether an organization wall stands (ADR-0105
 *   D1): under one, the menu names the active organization.
 *
 * There is no Setup override: the menu follows the served signals alone (the
 * ruling drops the card's settings key). Single-organization member
 * management stays reachable at Setup → Users (ruling 6384629949; the
 * Organization entry it named left the menu with objectstack#48186), so a
 * single-tenant menu without organization entries closes no door.
 *
 * Until the config resolves the defaults are the spec's absent readings
 * (multi-organization on, not managed), which is today's rendering.
 */

import { useEffect, useState } from 'react';
import { useAuth } from '@object-ui/auth';
import type { AuthPublicConfig, TenancyPosture } from '@object-ui/auth';

const POSTURES: readonly TenancyPosture[] = ['single', 'group', 'isolated'];

export interface OrgMenuPosture {
  /** `features.multiOrgEnabled !== false` — the spec's default-on reading. */
  multiOrgEnabled: boolean;
  /** `features.cloudManaged === true`. */
  cloudManaged: boolean;
  /** `features.hostOrganizationMenu === true` (objectstack#40089). */
  hostOrganizationMenu: boolean;
  /** `features.tenancyPosture` when it is a recognised posture, else `undefined`. */
  tenancyPosture: TenancyPosture | undefined;
}

const UNRESOLVED: OrgMenuPosture = {
  multiOrgEnabled: true,
  cloudManaged: false,
  hostOrganizationMenu: false,
  tenancyPosture: undefined,
};

/** The served `features` object, read into the three answers above. */
export function readOrgMenuPosture(features: AuthPublicConfig['features'] | null | undefined): OrgMenuPosture {
  const posture: unknown = features?.tenancyPosture;
  return {
    multiOrgEnabled: features?.multiOrgEnabled !== false,
    cloudManaged: features?.cloudManaged === true,
    hostOrganizationMenu: features?.hostOrganizationMenu === true,
    tenancyPosture:
      typeof posture === 'string' && (POSTURES as readonly string[]).includes(posture)
        ? (posture as TenancyPosture)
        : undefined,
  };
}

/**
 * Whether the account menu offers the built-in organization switcher: on a
 * multi-organization deployment the cloud does not manage, at two or more
 * memberships (one has nothing to switch to). The menu's organization ROWS are
 * the Account app's declared `grp_account_menu_organization` (objectstack#39901),
 * gated by the same served flags in metadata; on a cloud-managed environment
 * the cloud contributes its own there, so the switcher yields as well, and so
 * it does where the host serves its own organization entries
 * (`hostOrganizationMenu`, objectstack#40089).
 */
export function offersOrganizationSwitcher(input: {
  posture: Pick<OrgMenuPosture, 'multiOrgEnabled' | 'cloudManaged'> & Partial<Pick<OrgMenuPosture, 'hostOrganizationMenu'>>;
  membershipCount: number;
}): boolean {
  return (
    input.posture.multiOrgEnabled &&
    !input.posture.cloudManaged &&
    input.posture.hostOrganizationMenu !== true &&
    input.membershipCount > 1
  );
}

/**
 * The served `features` of `GET /auth/config`: `undefined` until the answer is
 * in, then the answer's `features` (`null` when it carried none or the read
 * failed — the server still enforces).
 */
export function useServedFeatures(): AuthPublicConfig['features'] | null | undefined {
  const { getAuthConfig } = useAuth();
  // A host with no config read has no answer to wait for.
  const [features, setFeatures] = useState<AuthPublicConfig['features'] | null | undefined>(() =>
    typeof getAuthConfig === 'function' ? undefined : null,
  );

  useEffect(() => {
    let cancelled = false;
    if (typeof getAuthConfig !== 'function') return;
    getAuthConfig()
      .then((cfg) => {
        if (!cancelled) setFeatures(cfg?.features ?? null);
      })
      .catch(() => {
        if (!cancelled) setFeatures(null);
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  return features;
}

export function useOrgMenuPosture(): OrgMenuPosture {
  const features = useServedFeatures();
  // Until the answer is in, and when it carries no features, the spec's
  // absent readings stand.
  return features ? readOrgMenuPosture(features) : UNRESOLVED;
}
