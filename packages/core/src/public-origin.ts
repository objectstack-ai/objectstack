// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The deployment's public origin: the ONE address a link that leaves the
 * Console is made absolute under (ADR-0043, URL clause as amended 2026-12-11).
 *
 * A notification's `actionUrl` is a path on this server, and stays one: the
 * inbox routes on it in-app, and a push carries it as a same-server route. A
 * reader outside the Console — a mail client, a Slack DM — can only open it
 * absolute, and every such link in one deployment has to name the same
 * address. So the origin is resolved in ONE place, here, and each reader asks
 * at the moment it builds a link. The answer, in order:
 *
 *  1. a **registered** origin — a host or plugin that is configured with the
 *     deployment's address says so ({@link PublicOriginService.register});
 *     `@objectstack/plugin-approvals`' `publicBaseUrl` option and
 *     `@objectstack/plugin-auth`'s configured `baseUrl` are registrants;
 *  2. else the deployment's configured address, in the order `os serve` reads
 *     it ({@link PUBLIC_ORIGIN_ENV_NAMES}), with `??`: a variable set to the
 *     empty string is a value, and an unusable one;
 *  3. else none. ⛔ Never a guessed `http://localhost:<port>`: an address
 *     nobody configured sends the reader somewhere that is not this deployment.
 *
 * Every answer is normalised once, through `URL` ({@link normalizePublicOrigin}),
 * so two readers hand out the same bytes for the same destination.
 *
 * ## Why this lives in `@objectstack/core`
 *
 * Its readers sit in packages that do not depend on each other
 * (`@objectstack/service-messaging`'s Slack channel and
 * `@objectstack/plugin-approvals`), and a generic channel must not read one
 * business plugin's option. Both already depend on this package, so hosting
 * the resolver here adds NO package edge to the graph, and no host has a
 * plugin to compose before its links agree.
 *
 * ## One per kernel, on the `public-origin` slot
 *
 * {@link publicOriginService} answers the kernel's instance and registers it
 * the first time anyone asks — the shape `@objectstack/runtime`'s
 * `recordSeedOutcome` gives the `seed-summary` slot. No plugin owns the slot:
 * registrants and readers alike go through that accessor.
 *
 * ## Register in `init()`, read from `start()` on
 *
 * A boot runs every plugin's `init()` before any `start()`, so an origin
 * registered in `init()` is in place before the first link is built. The
 * service holds that order rather than trusting it: a registration that
 * disagrees with an earlier one, or that arrives after an answer was handed
 * out and would change it, is refused with a
 * {@link PublicOriginRegistrationError}. So is a registration that disagrees
 * with the address the environment names (#40836, ruling B): a registered
 * origin outranks the variables only when they are unset, unusable, or name
 * the same origin. One deployment, one origin — a second address is a
 * configuration fault to fix, never something to pick between.
 */

/** The kernel service slot {@link publicOriginService} keeps the resolver on. */
export const PUBLIC_ORIGIN_SERVICE = 'public-origin';

/**
 * The variables that name the deployment's address, in the order they are
 * read: `OS_AUTH_URL`, its legacy spelling `BETTER_AUTH_URL`, then
 * `OS_BASE_URL`.
 */
export const PUBLIC_ORIGIN_ENV_NAMES = ['OS_AUTH_URL', 'BETTER_AUTH_URL', 'OS_BASE_URL'] as const;

/** One of {@link PUBLIC_ORIGIN_ENV_NAMES}. */
export type PublicOriginEnvName = (typeof PUBLIC_ORIGIN_ENV_NAMES)[number];

/** The environment the chain is read from: `process.env`, or a test's own. */
export type PublicOriginEnv = Readonly<Record<string, string | undefined>>;

/** What {@link PublicOriginService.resolve} answers. */
export interface PublicOriginResolution {
  /**
   * The origin — scheme, host (with a non-default port) and any base path,
   * no trailing slash — or `undefined` when none resolved.
   */
  readonly origin: string | undefined;
  /** Where it came from; `'none'` when {@link origin} is `undefined`. */
  readonly source: 'registered' | PublicOriginEnvName | 'none';
  /** Who registered it, when {@link source} is `'registered'`. */
  readonly registrant?: string;
  /** Set when {@link origin} is `undefined`: what was missing or wrong. */
  readonly problem?: string;
}

/**
 * The deployment-level resolver ({@link publicOriginService} answers the
 * kernel's one instance).
 */
export interface PublicOriginService {
  /**
   * Say that `origin` is this deployment's public origin. Call it from a
   * plugin's `init()`, with a name a person can find the setting by
   * (`"@objectstack/plugin-approvals publicBaseUrl option"`).
   *
   * The same origin again — in any spelling {@link normalizePublicOrigin}
   * reads alike, from any registrant — changes nothing.
   *
   * @throws PublicOriginRegistrationError `invalid` when `origin` is not an
   *   absolute `http(s)` URL; `conflict` when another origin is already
   *   registered; `environment` when one of {@link PUBLIC_ORIGIN_ENV_NAMES}
   *   is set to a usable address that is another origin; `late` when an
   *   answer was already handed out and this registration would change it.
   */
  register(registrant: string, origin: string): void;
  /**
   * The origin, read now: the registered one, else the environment's. Ask at
   * the moment a link is built, never once at boot for later use.
   */
  resolve(): PublicOriginResolution;
}

/**
 * `value` as a public origin — `scheme://host[:port][/base/path]`, no
 * trailing slash — or `undefined` when it is not an absolute `http(s)` URL.
 *
 * Read through `URL`, so the host is lower-cased, a default port is dropped,
 * and a username, password, query or fragment is not carried: only the
 * address is. A deployment served under a sub-path keeps that path.
 */
export function normalizePublicOrigin(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * The origin the environment alone names: the first variable of
 * {@link PUBLIC_ORIGIN_ENV_NAMES} that is set, normalised. A set variable is
 * the answer even when it is unusable — the chain does not read past it — so
 * an empty or malformed `OS_AUTH_URL` is reported, not silently replaced by
 * `OS_BASE_URL`.
 *
 * The `problem` names the variable and never repeats its value: a boot log
 * is no place for whatever was typed there.
 */
export function resolveEnvPublicOrigin(env: PublicOriginEnv = process.env): PublicOriginResolution {
  const name = PUBLIC_ORIGIN_ENV_NAMES.find((candidate) => env[candidate] !== undefined);
  if (!name) {
    return { origin: undefined, source: 'none', problem: 'none of OS_AUTH_URL, BETTER_AUTH_URL (legacy) or OS_BASE_URL is set' };
  }
  const origin = normalizePublicOrigin(env[name]);
  if (!origin) {
    return {
      origin: undefined,
      source: 'none',
      problem: `${name} is set, but not to an absolute http(s) URL such as https://app.example.com`,
    };
  }
  return { origin, source: name };
}

/**
 * A registration {@link PublicOriginService.register} refused. Read
 * {@link reason} and the named parties, not the message.
 */
export class PublicOriginRegistrationError extends Error {
  /**
   * `invalid`: the value is not an absolute `http(s)` URL. `conflict`:
   * another origin is already registered. `environment`: the variable that
   * names the deployment's address is set to another origin ({@link standing}
   * names it). `late`: an answer was already handed out, and this
   * registration would change it.
   */
  readonly reason: 'invalid' | 'conflict' | 'environment' | 'late';
  /** Who tried to register. */
  readonly registrant: string;
  /** The origin it tried to register, normalised; `undefined` when `invalid`. */
  readonly origin: string | undefined;
  /** What it disagrees with: the standing registration, the environment's address, or the answer already handed out. */
  readonly standing: PublicOriginResolution | undefined;

  constructor(
    reason: PublicOriginRegistrationError['reason'],
    registrant: string,
    origin: string | undefined,
    standing: PublicOriginResolution | undefined,
  ) {
    super(describeRefusal(reason, registrant, origin, standing));
    this.name = 'PublicOriginRegistrationError';
    this.reason = reason;
    this.registrant = registrant;
    this.origin = origin;
    this.standing = standing;
  }
}

function describeRefusal(
  reason: PublicOriginRegistrationError['reason'],
  registrant: string,
  origin: string | undefined,
  standing: PublicOriginResolution | undefined,
): string {
  if (reason === 'invalid') {
    return `Public origin: '${registrant}' registers a value that is not an absolute http(s) URL such as https://app.example.com. Nothing was registered.`;
  }
  if (reason === 'conflict') {
    return `Public origin: '${registrant}' registers ${origin}, but '${standing?.registrant}' already registered ${standing?.origin}. `
      + 'A deployment has one public origin, and every link that leaves the Console is built under it: make the two settings agree, or remove one.';
  }
  if (reason === 'environment') {
    // The variable's value is repeated here, unlike in `resolveEnvPublicOrigin`'s
    // `problem`: it is a usable address, already normalised, and the operator
    // cannot make the two settings agree without seeing both.
    return `Public origin: '${registrant}' registers ${origin}, but ${standing?.source} names ${standing?.origin}. `
      + 'A deployment has one public origin, and every link that leaves the Console (sign-in, invitation and approval e-mails, the Slack DM) is built under it: '
      + `set ${standing?.source} and '${registrant}' to the same address, or remove one.`;
  }
  const answered = standing?.origin
    ? `${standing.origin} (from ${standing.source})`
    : 'none';
  return `Public origin: '${registrant}' registers ${origin} after the origin was already read as ${answered}, so a link may already carry that answer. `
    + 'Register in the plugin\'s init(), before any start() builds a link, or make the two settings agree.';
}

/** {@link createPublicOriginService}'s options. */
export interface PublicOriginServiceOptions {
  /** The environment the chain is read from, asked on every {@link PublicOriginService.resolve}; default `process.env`. */
  env?: () => PublicOriginEnv;
}

/**
 * A resolver of its own. Hosts and plugins do not call this: they ask
 * {@link publicOriginService} for the kernel's instance, so that they all
 * read the same one.
 */
export function createPublicOriginService(options: PublicOriginServiceOptions = {}): PublicOriginService {
  const readEnv = options.env ?? (() => process.env);
  let registered: { registrant: string; origin: string } | undefined;
  /** The last answer handed out: what a later registration may no longer contradict. */
  let answered: PublicOriginResolution | undefined;

  return {
    register(registrant: string, origin: string): void {
      const normalised = normalizePublicOrigin(origin);
      if (!normalised) throw new PublicOriginRegistrationError('invalid', registrant, undefined, undefined);
      if (registered) {
        if (registered.origin === normalised) return;
        throw new PublicOriginRegistrationError('conflict', registrant, normalised, {
          origin: registered.origin,
          source: 'registered',
          registrant: registered.registrant,
        });
      }
      // [#40836, ruling B] A set, usable variable is the deployment's address
      // as much as a registration is: a registration naming another origin is
      // refused rather than allowed to outrank it silently. An unset or
      // unusable variable names no address, so it has nothing to disagree with.
      const fromEnv = resolveEnvPublicOrigin(readEnv());
      if (fromEnv.origin !== undefined && fromEnv.origin !== normalised) {
        throw new PublicOriginRegistrationError('environment', registrant, normalised, fromEnv);
      }
      if (answered && answered.origin !== normalised) {
        throw new PublicOriginRegistrationError('late', registrant, normalised, answered);
      }
      registered = { registrant, origin: normalised };
    },

    resolve(): PublicOriginResolution {
      answered = registered
        ? { origin: registered.origin, source: 'registered', registrant: registered.registrant }
        : resolveEnvPublicOrigin(readEnv());
      return answered;
    },
  };
}

/**
 * The part of a plugin context (or a kernel) {@link publicOriginService}
 * needs: the service registry's two doors.
 */
export interface PublicOriginHost {
  getService<T>(name: string): T;
  registerService(name: string, service: unknown): unknown;
}

/**
 * The kernel's public-origin resolver: the instance on the
 * {@link PUBLIC_ORIGIN_SERVICE} slot, registered there the first time anyone
 * asks. Registrants call it in `init()` and readers whenever they build a
 * link; whoever is first creates the instance the rest then share.
 *
 * `getService` THROWS on an empty slot, which is how "not yet" is read. A slot
 * held by something that is not a resolver is a composition fault this does
 * not paper over: the registration below is then the kernel's to refuse
 * (`Service 'public-origin' already registered`).
 */
export function publicOriginService(host: PublicOriginHost): PublicOriginService {
  let held: unknown;
  try {
    held = host.getService<unknown>(PUBLIC_ORIGIN_SERVICE);
  } catch {
    held = undefined;
  }
  if (isPublicOriginService(held)) return held;
  const created = createPublicOriginService();
  host.registerService(PUBLIC_ORIGIN_SERVICE, created);
  return created;
}

function isPublicOriginService(value: unknown): value is PublicOriginService {
  const candidate = value as Partial<PublicOriginService> | null;
  return typeof candidate?.register === 'function' && typeof candidate?.resolve === 'function';
}
