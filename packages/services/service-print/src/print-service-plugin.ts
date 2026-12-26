// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext, TenancyPostureSource } from '@objectstack/core';
import { classifyAdmissionTenancyPosture } from '@objectstack/core';
import type { IAuthService, IHttpServer } from '@objectstack/spec/contracts';
import type { TenancyPosture } from '@objectstack/spec/security';
import { resolvePrintLocale } from './caller-locale.js';
import { createChromiumDriver } from './chromium-driver.js';
import {
  describeConsoleUrl,
  describeEndpoint,
  resolvePrintPlacement,
  type PrintPlacementOptions,
  type PrintPlacementResolution,
} from './config.js';
import { principalSessionMinterOf } from './principal-session.js';
import { createPrintDoorMember } from './print-door-member.js';
import { PRINT_RECORDS_ROUTE, registerPrintRoutes, type PrintRoutesDeps } from './print-routes.js';
import { PrintService, type PrintEngine } from './print-service.js';

/** The service-registry slot the plugin registers {@link PrintService} under. */
export const PRINT_SERVICE = 'print' as const;

/** Plugin configuration: where the engine runs, where it loads the console from, and whether a boot contacts it. */
export interface PrintServicePluginOptions extends PrintPlacementOptions {
  /**
   * Whether `start()` opens the engine once and reports what it found. Default
   * `true`: a deployment learns at boot that its browser does not answer.
   *
   * `false` is for a host that boots one kernel per environment against a
   * remote browser billed by the session: a boot then opens no browser and
   * waits for none. The engine reads `unprobed` until the first print, which
   * opens it. A placement that is missing or misconfigured is reported at boot
   * either way, since reading it contacts nothing.
   *
   * The host's choice when it composes the plugin, so it has no environment
   * variable.
   */
  probeAtStart?: boolean;
}

/**
 * PrintServicePlugin — registers the `print` service and its one HTTP door.
 *
 * Composed on every served boot: `print` is on the platform's always-on
 * capability slate (`PLATFORM_ALWAYS_ON_CAPABILITIES`, `@objectstack/spec`), so
 * `os serve`, `os start` and `os dev` mount this plugin without the app asking,
 * and `--preset minimal` leaves it out. An app that lists it in its own
 * `plugins[]` keeps that one instance, with its options. Composing it loads no
 * browser driver: `playwright-core` is imported on the first browser open, and
 * a deployment with no engine never opens one. Two doors reach the service: the
 * in-process `print` service, and `POST /api/v1/print/records` on the
 * kernel's HTTP server (`print-routes.ts`), which answers the record's PDF as
 * a download. The plugin registers no action. An app's declared `type: 'api'`
 * action that targets the route delivers the PDF: the REST action door relays
 * the attachment byte for byte and the console saves it; MCP `run_action` and
 * the host door `dispatchAction` carry no file and answer it `502`.
 *
 * Lifecycle:
 *   - `init`: read the placement (options, then `OS_PRINT_*`), build the
 *     driver for it, and register the service.
 *   - `start`: probe the engine — launch the local executable or connect to the
 *     remote endpoint, read its version, close — and say what it found, once.
 *     A ready engine logs its placement and Chromium version. A misconfigured
 *     or unreachable engine logs a `warn` naming the consequence and the
 *     remedy, so a deployment learns it at boot and never at its first print.
 *     An engine nobody configured logs the same remedy at `info`: the plugin
 *     is composed on every boot, so a deployment that does not print would
 *     otherwise warn on every start about a choice it made. A host that passes
 *     `probeAtStart: false` contacts no engine here, and says so at `info`: the
 *     first print opens the browser. Printing is a
 *     capability, not a store: a missing engine makes the deployment visibly
 *     smaller and loses nothing, and the console prints from the browser.
 *   - `kernel:ready`: the services a print needs (the auth service's
 *     principal-session mint and the data engine)
 *     are registered by other plugins, so their absence is reported only once
 *     every plugin has started. `status()` reads them at call time either way.
 *     The door is mounted then too, on every path — an engine that is not
 *     configured is answered by the door as the service refuses it
 *     (`SERVICE_UNAVAILABLE` / `503`), never by an unmounted route. A kernel
 *     with no HTTP server mounts no door, and says so once.
 *
 * The same door is also a member of the service, `handlePrintDoor`
 * (`IPrintDoorService`, #36840): a kernel with no `http.server` — a hosted
 * tenant kernel — is reached through the runtime dispatcher's `/print`
 * domain, which forwards the request to it. The member runs the very
 * registration the mount runs, on a private table that never listens.
 */
export class PrintServicePlugin implements Plugin {
  name = 'com.objectstack.service.print';
  providesServices = [PRINT_SERVICE];
  version = '1.0.0';
  type = 'standard' as const;

  private service?: PrintService;
  private placement?: PrintPlacementResolution;

  constructor(private readonly options: PrintServicePluginOptions = {}) {}

  async init(ctx: PluginContext): Promise<void> {
    const placement = resolvePrintPlacement(this.options, process.env);
    this.placement = placement;
    const driver = placement.state === 'configured' ? createChromiumDriver(placement.resolved, undefined, { logger: ctx.logger }) : null;
    const optional = <T>(name: string): T | undefined => {
      try {
        return ctx.getService<T>(name) ?? undefined;
      } catch {
        return undefined;
      }
    };
    const service: PrintService = new PrintService({
      placement,
      probeAtStart: this.options.probeAtStart !== false,
      driver,
      getEngine: () => optional<PrintEngine>('objectql'),
      getMinter: () => principalSessionMinterOf(optional<IAuthService>('auth')),
      resolveLocale: (context) => resolvePrintLocale(ctx, context),
      logger: ctx.logger,
      // [#36840] The print door for a kernel with no `http.server` (a hosted
      // tenant kernel): the runtime dispatcher's `/print` domain forwards the
      // request to this service's `handlePrintDoor`, which runs
      // `registerPrintRoutes` — the mount the `http.server` branch at
      // `kernel:ready` runs — over this kernel, on a private table that never
      // listens, built on the first request.
      printDoor: createPrintDoorMember((http) => registerPrintRoutes(http, printRoutesDeps(ctx, service))),
    });
    this.service = service;
    ctx.registerService(PRINT_SERVICE, service);
  }

  async start(ctx: PluginContext): Promise<void> {
    const { service, placement } = this;
    if (!service || !placement) return;
    ctx.hook('kernel:ready', async () => this.mountDoor(ctx, service));
    if (placement.state === 'unconfigured') {
      ctx.logger.info(`PrintServicePlugin: ${placement.reason}`);
      return;
    }
    if (placement.state === 'misconfigured') {
      ctx.logger.warn(`PrintServicePlugin: printing is off until this is fixed — ${placement.reason}`);
      return;
    }
    const { resolved } = placement;
    const where =
      resolved.placement === 'local'
        ? `local executable ${resolved.target}`
        : `remote endpoint ${describeEndpoint(resolved.target)}`;
    if (this.options.probeAtStart === false) {
      ctx.logger.info(
        `PrintServicePlugin: the ${where} was not contacted at start (probeAtStart is false); the first print opens it. ` +
          `Console at ${describeConsoleUrl(resolved.consoleUrl)}`,
      );
      return;
    }
    await service.probe();
    const probed = service.status();
    if (probed.version === undefined) {
      ctx.logger.warn(`PrintServicePlugin: printing is off until this is fixed — ${probed.reason}`);
      return;
    }
    ctx.logger.info(`PrintServicePlugin: Chromium ${probed.version} on the ${where}; console at ${describeConsoleUrl(resolved.consoleUrl)}`);
    ctx.hook('kernel:ready', async () => {
      const ready = service.status();
      if (ready.state !== 'ready') {
        ctx.logger.warn(`PrintServicePlugin: printing is off until this is fixed — ${ready.reason}`);
      }
    });
  }

  /**
   * Mount the print door on the kernel's HTTP server. Every service the door
   * reads is read per request, so a provider that registers after this hook is
   * still seen.
   */
  private mountDoor(ctx: PluginContext, service: PrintService): void {
    let http: IHttpServer | undefined;
    try {
      http = ctx.getService<IHttpServer>('http-server') ?? undefined;
    } catch {
      http = undefined;
    }
    if (!http) {
      ctx.logger.warn(
        `PrintServicePlugin: no HTTP server is registered, so the print door (POST ${PRINT_RECORDS_ROUTE}) is not ` +
          'mounted on this kernel. A host whose runtime dispatcher serves this kernel reaches the door through ' +
          'the print service\'s handlePrintDoor (its /print domain); otherwise a console action cannot print a ' +
          'record. The print service is still reachable in-process (kernel.getService("print")).',
      );
      return;
    }
    registerPrintRoutes(http, printRoutesDeps(ctx, service));
    ctx.logger.info(`PrintServicePlugin: print door mounted at POST ${PRINT_RECORDS_ROUTE}`);
  }

  async destroy(): Promise<void> {
    this.service = undefined;
    this.placement = undefined;
  }
}

/**
 * What the door reads, per request: the one set both faces of the door (the
 * `http.server` mount and the `handlePrintDoor` member) are composed over.
 */
function printRoutesDeps(ctx: PluginContext, service: PrintService): PrintRoutesDeps {
  const optional = <T>(name: string): T | undefined => {
    try {
      return ctx.getService<T>(name) ?? undefined;
    } catch {
      return undefined;
    }
  };
  return {
    print: service,
    getEngine: () => optional<unknown>('objectql'),
    getAuth: () => optional<IAuthService>('auth'),
    resolveTenancyPosture: () => resolveAdmissionTenancyPosture(ctx),
  };
}

/**
 * The tenancy posture in force, for the door's admission (the resolver's two
 * posture-conditional API-key refusals). Read through the kernel's async
 * accessor, per request, and classified by the platform's one rule
 * (`classifyAdmissionTenancyPosture`): a `tenancy` service never registered is
 * a kernel with no organization wall, answered `undefined`; one that is
 * registered and cannot answer rejects, and the door answers that outage. A
 * host with no async accessor (a `LiteKernel`) registers no `tenancy` service
 * either, and is answered `undefined`.
 */
async function resolveAdmissionTenancyPosture(ctx: PluginContext): Promise<TenancyPosture | undefined> {
  const kernel = ctx.getKernel?.() as
    | { getServiceAsync?: <T>(name: string, scopeId?: string) => Promise<T> }
    | undefined;
  if (!kernel || typeof kernel.getServiceAsync !== 'function') return undefined;
  return classifyAdmissionTenancyPosture(() => kernel.getServiceAsync!<TenancyPostureSource>('tenancy'));
}
