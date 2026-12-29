// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The text of the screen watermark, put on the `GET /auth/get-session` answer.
 *
 * Whether there is a mark is the `screen-watermark` service's answer
 * (`@objectstack/spec/contracts`); the open edition registers none, and then
 * nothing here reads anything. Whom the mark names is decided here, on the
 * server, for two reasons: an ordinary member may not read `phone_number`, and
 * a browser in an impersonation session holds the impersonated person's
 * identity, not the administrator's.
 */

import type { IScreenWatermarkService, ScreenWatermarkIdentity } from '@objectstack/spec/contracts';
import { isPlaceholderEmail } from './placeholder-email.js';

/** Finds the service on the kernel that serves the session; `undefined` where none is registered. */
export type ScreenWatermarkSource = () => IScreenWatermarkService | undefined;

/** How many characters of the user id stand for a person with neither email nor phone. */
const USER_ID_TAIL = 8;

const SYSTEM_CTX = { isSystem: true };

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const digitsOf = (value: string): string => value.replace(/\D/g, '');

/**
 * A phone number with its middle starred: `138****5678`. The number is
 * administrators' data, and the mark is in sight of anyone who passes the
 * screen; what is left still tells two people of one name apart. A mainland
 * China number drops its country code, as it is written there.
 */
export function maskPhoneNumber(phone: string): string {
  const digits = digitsOf(phone);
  const plus = phone.trim().startsWith('+') ? '+' : '';
  // `+1…` with ten more digits is North America, not a mainland number.
  const mainland = /^(?:\+?86)?(1\d{10})$/.exec(plus + digits)?.[1];
  if (mainland) return `${mainland.slice(0, 3)}****${mainland.slice(-4)}`;
  if (digits.length < 8) return `****${digits.slice(-2)}`;
  return `${plus}${digits.slice(0, digits.length < 10 ? 2 : 3)}****${digits.slice(-4)}`;
}

/** The person's row as the mark reads it. */
export interface ScreenWatermarkPerson {
  id: string;
  name?: unknown;
  email?: unknown;
  phone_number?: unknown;
}

/** Whom the mark names, for one person. Always answers an account, so a mark can always be traced. */
export function screenWatermarkIdentity(person: ScreenWatermarkPerson): ScreenWatermarkIdentity {
  const name = text(person.name);
  const email = text(person.email);
  const phone = text(person.phone_number);
  const account = email && !isPlaceholderEmail(email)
    ? email
    : phone ? maskPhoneNumber(phone) : person.id.slice(-USER_ID_TAIL);
  // A phone-only account created without a name is named by its number, which
  // would print in full what the account line stars.
  const nameIsPhone = phone !== '' && digitsOf(name) !== '' && !/\p{L}/u.test(name)
    && digitsOf(phone).endsWith(digitsOf(name));
  const shown = name && name !== account && !nameIsPhone && !isPlaceholderEmail(name);
  return shown ? { name, account } : { account };
}

interface PersonReader {
  findOne(object: string, query: Record<string, unknown>): Promise<unknown>;
}

/**
 * Whom a watermark names, for one person at the keyboard: the administrator
 * `impersonatedBy` names in an impersonation session, the user otherwise. The
 * screen watermark reads it here, and so does whoever marks a file with the
 * same name (objectstack#46319). Never throws: a person whose row cannot be
 * read is still named, from what the caller holds.
 */
export async function resolveWatermarkPerson(input: {
  engine: unknown;
  user: { id: string; name?: unknown; email?: unknown };
  impersonatedBy?: unknown;
}): Promise<ScreenWatermarkIdentity> {
  const { engine, user } = input;
  const administrator = text(input.impersonatedBy);
  const personId = administrator || user.id;
  const held: ScreenWatermarkPerson = administrator ? { id: administrator } : user;
  let row: ScreenWatermarkPerson | undefined;
  try {
    row = ((await (engine as PersonReader | undefined)?.findOne('sys_user', {
      where: { id: personId },
      fields: ['id', 'name', 'email', 'phone_number'],
      context: SYSTEM_CTX,
    })) ?? undefined) as ScreenWatermarkPerson | undefined;
  } catch (err: any) {
    console.warn(
      '[auth] the watermark could not read the person\'s record; it names them from the session:',
      err?.message ?? String(err),
    );
  }
  return screenWatermarkIdentity({ ...held, ...row, id: personId });
}

/**
 * The mark of one session, or `undefined` for none.
 *
 * Never throws: a fault here must not sign anybody out. A switch that cannot
 * be read shows no mark and says so.
 */
export async function resolveScreenWatermark(input: {
  source: ScreenWatermarkSource | undefined;
  engine: unknown;
  user: { id: string; name?: unknown; email?: unknown };
  session: { activeOrganizationId?: unknown; impersonatedBy?: unknown } | undefined;
}): Promise<ScreenWatermarkIdentity | undefined> {
  const { source, engine, user, session } = input;
  try {
    const service = source?.();
    if (!service) return undefined;
    const organizationId = text(session?.activeOrganizationId) || undefined;
    if (!(await service.isShown({ organizationId }))) return undefined;
  } catch (err: any) {
    console.warn(
      '[auth] the screen watermark switch could not be read, so this session shows no watermark:',
      err?.message ?? String(err),
    );
    return undefined;
  }

  return resolveWatermarkPerson({ engine, user, impersonatedBy: session?.impersonatedBy });
}
