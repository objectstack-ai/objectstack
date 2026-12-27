// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
import {
  BRANDING_LOGO_ADDRESS_SERVICE,
  STANDALONE_IMAGE_SERVICE_NAME,
  brandingLogoWritePredicate,
  createBrandingLogoAddressService,
  type BrandingLogoDoorOptions,
  type BrandingLogoImageReader,
} from './branding-logo-door.js';
import type { SettingsService } from './settings-service.js';
import { UnknownKeyError, UnknownNamespaceError } from './settings-service.types.js';

/**
 * How the settings plugin composes the branding logo door
 * (`branding-logo-door.ts`): the storage reader is read per call (the storage
 * plugin may register in any order, and a kernel may have none), and the logo
 * is the saved `branding.logo_url`, read per request.
 */

/**
 * What the door's sources read of a kernel: its services, and a logger when it
 * has one. A host that mounts the door itself passes those of the environment
 * it mounts it for.
 */
type BrandingLogoKernel = Pick<PluginContext, 'getService'> & Partial<Pick<PluginContext, 'logger'>>;

const BRANDING_NAMESPACE = 'branding';
const LOGO_KEY = 'logo_url';

/** The storage service's standalone-image reader, or `undefined` when the kernel has none. */
export function standaloneImageReaderOf(ctx: Pick<PluginContext, 'getService'>): () => BrandingLogoImageReader | undefined {
  return () => {
    try {
      const reader = ctx.getService<BrandingLogoImageReader>(STANDALONE_IMAGE_SERVICE_NAME);
      return reader && typeof reader.read === 'function' && typeof reader.inspect === 'function' ? reader : undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * Offer the logo door's two non-HTTP halves, called once the posture decided
 * whether `branding` is offered: the write predicate on `branding.logo_url`
 * (only where the namespace is registered), and the address service the
 * runtime-config door hands anonymous readers the door's address from.
 */
export function offerBrandingLogo(ctx: PluginContext, service: SettingsService): void {
  let offered = true;
  try {
    service.getManifest(BRANDING_NAMESPACE);
  } catch {
    offered = false;
  }
  if (offered) service.registerWritePredicate(BRANDING_NAMESPACE, LOGO_KEY, brandingLogoWritePredicate(standaloneImageReaderOf(ctx)));
  ctx.registerService(BRANDING_LOGO_ADDRESS_SERVICE, createBrandingLogoAddressService(brandingLogoDoorOptions(ctx, service)));
}

/**
 * The door's sources on `ctx`'s kernel: the logo saved through `service`, and
 * that kernel's storage reader. Exported for a host that mounts
 * `registerBrandingLogoDoor` for an environment itself, so which row and which
 * file the door may serve is decided here and in the door, never by a host's
 * copy. A kernel with its own HTTP server needs no such mount: the settings
 * plugin already made it.
 *
 * ⛔ The door is one fixed path and never looks at the hostname. Mount it only
 * on a server, or a routed app, that no other environment's hostname reaches:
 * mounted twice on one shared server, the first mount answers every hostname,
 * with one environment's logo on another's sign-in page.
 */
export function brandingLogoDoorOptions(ctx: BrandingLogoKernel, service: SettingsService): BrandingLogoDoorOptions {
  return {
    async readLogo() {
      try {
        // No caller: under `single` this resolves the deployment's one
        // organization, the read the runtime-config door makes. The row comes
        // with it: the door serves a stored file only when the person who
        // saved the setting uploaded it.
        const { resolved, row } = await service.getWithRow(BRANDING_NAMESPACE, LOGO_KEY, {});
        if (resolved.source === 'default') return undefined;
        const value = typeof resolved.value === 'string' ? resolved.value.trim() : '';
        if (value === '') return undefined;
        return { value, savedBy: row?.updatedBy ?? null, organizationId: row?.organizationId ?? null };
      } catch (err) {
        // Not offered (a walled posture) or not declared: no logo here.
        if (err instanceof UnknownNamespaceError || err instanceof UnknownKeyError) return undefined;
        throw err;
      }
    },
    reader: standaloneImageReaderOf(ctx),
    logger: ctx.logger,
  };
}
