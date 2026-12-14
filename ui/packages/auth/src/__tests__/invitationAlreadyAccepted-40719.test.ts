/**
 * objectstack#40719 — the organization an already-accepted invitation names
 * survives the client boundary.
 *
 * plugin-auth answers `GET /organization/get-invitation` for a signed-in
 * recipient who already accepted the invitation, and is a member of its
 * organization now, with `409 INVITATION_ALREADY_ACCEPTED` and the joined
 * organization's `organizationId`, `organizationName` and `organizationSlug`
 * in the flat body. The console welcomes the invitee by that name and opens
 * that organization, so the thrown error has to carry the three. This drives
 * the REAL client over a mocked `fetch`, like `org-error-code-4474.test.ts`
 * next door.
 */

import { describe, it, expect, vi } from 'vitest';
import { createAuthClient } from '../createAuthClient';

type CarriedError = Error & {
  code?: string;
  status?: number;
  organizationId?: unknown;
  organizationName?: unknown;
  organizationSlug?: unknown;
};

function answering(pathFragment: string, status: number, body: unknown) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return new Response(JSON.stringify(url.includes(pathFragment) ? body : {}), {
      status: url.includes(pathFragment) ? status : 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

const clientWith = (fetchFn: ReturnType<typeof answering>) =>
  createAuthClient({ baseURL: 'http://localhost/api/auth', fetchFn: fetchFn as unknown as typeof fetch });

async function rejectionOf(promise: Promise<unknown>): Promise<CarriedError> {
  try {
    await promise;
  } catch (err) {
    return err as CarriedError;
  }
  throw new Error('expected the call to reject, but it resolved');
}

/** plugin-auth `invitation-already-accepted.ts`: the refusal, as the route sends it. */
const ALREADY_ACCEPTED_BODY = {
  code: 'INVITATION_ALREADY_ACCEPTED',
  message: 'You have already accepted this invitation and are a member of the organization',
  organizationId: 'org-42',
  organizationName: 'Acme',
  organizationSlug: 'acme',
};

describe('#40719 — get-invitation\'s INVITATION_ALREADY_ACCEPTED carries the joined organization', () => {
  it('carries organizationId, organizationName and organizationSlug beside the code and status', async () => {
    const client = clientWith(answering('/organization/get-invitation', 409, ALREADY_ACCEPTED_BODY));

    const err = await rejectionOf(client.getInvitation('inv-1'));
    expect(err.code).toBe('INVITATION_ALREADY_ACCEPTED');
    expect(err.status).toBe(409);
    expect(err.organizationId).toBe('org-42');
    expect(err.organizationName).toBe('Acme');
    expect(err.organizationSlug).toBe('acme');
    // MUST NOT CHANGE: the message is the server's, as before.
    expect(err.message).toBe(ALREADY_ACCEPTED_BODY.message);
  });

  it('CONTROL: a value that is not a non-empty string is not carried', async () => {
    const client = clientWith(
      answering('/organization/get-invitation', 409, {
        ...ALREADY_ACCEPTED_BODY,
        organizationId: 42,
        organizationName: '',
        organizationSlug: { slug: 'acme' },
      }),
    );

    const err = await rejectionOf(client.getInvitation('inv-1'));
    expect(err.code).toBe('INVITATION_ALREADY_ACCEPTED');
    expect(err).not.toHaveProperty('organizationId');
    expect(err).not.toHaveProperty('organizationName');
    expect(err).not.toHaveProperty('organizationSlug');
  });

  it('CONTROL: the vendor\'s INVITATION_NOT_FOUND names no organization', async () => {
    const client = clientWith(
      answering('/organization/get-invitation', 400, { code: 'INVITATION_NOT_FOUND', message: 'Invitation not found' }),
    );

    const err = await rejectionOf(client.getInvitation('inv-1'));
    expect(err.code).toBe('INVITATION_NOT_FOUND');
    expect(err.status).toBe(400);
    expect(err).not.toHaveProperty('organizationId');
    expect(err).not.toHaveProperty('organizationName');
    expect(err).not.toHaveProperty('organizationSlug');
  });
});
