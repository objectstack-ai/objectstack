// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  classifyAdmissionTenancyPosture,
  effectiveTenancyPosture,
  type PluginContext,
  type TenancyPostureSource,
} from '@objectstack/core';
import type { TenancyPosture } from '@objectstack/spec/security';

/**
 * [ADR-0131 D3 · D12 items 7–8 · D11] The deployment's EFFECTIVE tenancy
 * posture, for the walled refusal a direct-mount registrar asks of a route that
 * writes the environment's catalog. One reader for every registrar
 * `direct-mount-composition.ts` mounts, so two of them cannot judge two
 * postures.
 *
 * Read per request, off the registrar's own kernel: the one its service lookup
 * reads, so the posture judged and the service that writes come from the same
 * kernel. Through the shared classification
 * (`classifyAdmissionTenancyPosture`): no `tenancy` service is the supported
 * composition and answers `undefined`, inert as `single` is, while one that is
 * registered and cannot answer raises `AuthzStoreUnavailableError`, never a
 * permit. A host with no async accessor (`KernelBase`-shaped) supports no
 * service factories, so "not registered" is the only fault its synchronous
 * lookup reports, and it is read as that same composition.
 */
export async function tenancyPostureInForce(ctx: PluginContext): Promise<TenancyPosture | undefined> {
  const kernel = (typeof ctx.getKernel === 'function' ? ctx.getKernel() : undefined) as
    | { getServiceAsync?: <T>(name: string) => Promise<T> }
    | undefined;
  if (kernel && typeof kernel.getServiceAsync === 'function') {
    return classifyAdmissionTenancyPosture(() => kernel.getServiceAsync!<TenancyPostureSource>('tenancy'));
  }
  try {
    return effectiveTenancyPosture(ctx.getService<TenancyPostureSource>('tenancy'));
  } catch {
    return undefined;
  }
}
