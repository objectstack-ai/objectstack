// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { RecordAttachmentsPanel } from '../RecordAttachmentsPanel';

/**
 * A stand-in `XMLHttpRequest` for the ObjectStack upload adapter's byte PUT:
 * the panel asks for progress (objectstack#39274), so the adapter sends the
 * bytes through XHR, which jsdom would otherwise put on the network. `auto`
 * answers 200 as soon as the bytes are sent; otherwise a test drives each
 * request with `progress` and `respond`. Every request is kept in `sent`.
 */
function fakeXhr({ auto }: { auto: boolean }) {
  const sent: FakeXhr[] = [];
  class FakeXhr {
    method = '';
    url = '';
    status = 0;
    responseText = '';
    aborted = false;
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = {
      onprogress: null,
    };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader() {}
    send() {
      sent.push(this);
      if (auto) queueMicrotask(() => this.respond(200));
    }
    abort() {
      this.aborted = true;
      this.onabort?.();
    }
    progress(loaded: number, total: number) {
      this.upload.onprogress?.({ lengthComputable: true, loaded, total });
    }
    respond(status: number, text = '') {
      this.status = status;
      this.responseText = text;
      this.onload?.();
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return sent;
}

const ROW = {
  id: 'a1',
  file_id: 'f1',
  file_name: 'report.pdf',
  mime_type: 'application/pdf',
  size: 1024,
  uploaded_by: 'someone-else',
};

function makeDataSource(overrides: Partial<Record<'find' | 'create' | 'delete', any>> = {}) {
  return {
    find: vi.fn(async () => [ROW]),
    create: vi.fn(async () => ({ id: 'a2' })),
    delete: vi.fn(async () => ({})),
    ...overrides,
  };
}

function setup(dataSource: any) {
  render(
    <RecordAttachmentsPanel
      objectName="att_case"
      recordId="r1"
      dataSource={dataSource}
      currentUserId="me"
    />,
  );
}

beforeEach(() => vi.restoreAllMocks());

/**
 * Open the only row's ⋮ menu and choose `item`: a file row carries its
 * Download and Delete in that menu since the dense attachments rows
 * (objectstack#35602).
 */
async function chooseRowAction(user: ReturnType<typeof userEvent.setup>, item: string) {
  await user.click(screen.getByRole('button', { name: /^More for / }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

/**
 * Press a row's delete and answer the confirm dialog it opens (objectui#12248:
 * the delete asks first, through `ActionConfirmDialog`). The delete-path pins
 * below are about what happens AFTER the user confirms.
 */
async function deleteAndConfirm(user: ReturnType<typeof userEvent.setup>) {
  await chooseRowAction(user, 'Delete attachment');
  const dialog = await screen.findByRole('alertdialog');
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
}

describe('RecordAttachmentsPanel — server-denial error mapping (#2755)', () => {
  it('maps ATTACHMENT_DELETE_DENIED to the friendly uploader/editor message', async () => {
    const dataSource = makeDataSource({
      delete: vi.fn(async () => {
        throw new Error(
          '403: Cannot delete attachment a1: only the uploader or a user who can edit the parent record (att_case/r1) may delete it (ATTACHMENT_DELETE_DENIED)',
        );
      }),
    });
    setup(dataSource);
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    // The delete button renders for EVERY row (server is the gate).
    const user = userEvent.setup();
    await deleteAndConfirm(user);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Only the uploader or someone who can edit this record may delete this attachment.',
      ),
    );
    // The optimistic removal must NOT have happened on failure.
    expect(screen.getByText('report.pdf')).toBeInTheDocument();
  });

  it('maps PERMISSION_DENIED (no delete bit in the baseline) to friendly copy', async () => {
    const dataSource = makeDataSource({
      delete: vi.fn(async () => {
        const err: any = new Error("[Security] Access denied: operation 'delete' …");
        err.code = 'PERMISSION_DENIED';
        throw err;
      }),
    });
    setup(dataSource);
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    const user = userEvent.setup();
    await deleteAndConfirm(user);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent("You don't have permission to do that."),
    );
  });

  it('successful delete removes the row without an error banner', async () => {
    const dataSource = makeDataSource();
    setup(dataSource);
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    const user = userEvent.setup();
    await deleteAndConfirm(user);

    await waitFor(() => expect(screen.queryByText('report.pdf')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(dataSource.delete).toHaveBeenCalledWith('sys_attachment', 'a1');
  });
});

/**
 * A denied list is not an empty list (#4269).
 *
 * A member denied the parent opened a record holding 2095+ attachments; the
 * `sys_attachment` list read answered 403 and the panel rendered "No
 * attachments yet. Upload a file to get started." — an assertion about the
 * record's contents that the panel had no standing to make, plus an Upload
 * the server would refuse.
 *
 * The 403 arrives as a THROW: the ObjectStack adapter's `find()` degrades only
 * a non-authz 404 to `{ data: [], total: 0 }` and rethrows everything else, so
 * the panel's `catch` is where the two verdicts were being merged.
 */
describe('RecordAttachmentsPanel — denied vs empty list (#4269)', () => {
  /** The decorated shape the adapter rethrows: `httpStatus` + semantic code. */
  function deniedListSource() {
    return makeDataSource({
      find: vi.fn(async () => {
        throw Object.assign(
          new Error(
            "[Security] Access denied: operation 'find' on sys_attachment for user u-42 (2095 rows withheld)",
          ),
          { httpStatus: 403, code: 'PERMISSION_DENIED' },
        );
      }),
    });
  }

  it('THE DEFECT — a 403 list read renders the denied state, never "No attachments yet"', async () => {
    setup(deniedListSource());

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-denied')).toBeInTheDocument(),
    );
    expect(screen.getByText("You don't have access to these attachments.")).toBeInTheDocument();
    // The empty state is reserved for a genuine 200-with-zero-rows.
    expect(document.querySelector('[data-attachments-empty]')).toBeNull();
  });

  it('withdraws the Upload affordance under a denied list', async () => {
    setup(deniedListSource());

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-denied')).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });

  // The objectui#2532 failure mode — raw error dump, status code, leaked row
  // counts — was ABSENT before this change and must stay absent: the denied
  // state renders the i18n sentence and nothing sourced from the error.
  it('leaks nothing from the error body — no status code, no server text, no row count', async () => {
    setup(deniedListSource());

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-denied')).toBeInTheDocument(),
    );
    const panel = screen.getByTestId('record-attachments-panel');
    expect(panel.textContent).not.toMatch(/403/);
    expect(panel.textContent).not.toMatch(/2095/);
    expect(panel.textContent).not.toMatch(/u-42/);
    expect(panel.textContent).not.toMatch(/\[Security\]|Access denied: operation/);
    // The denial is a state, not an error banner.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('classifies a PERMISSION_DENIED code carrying no numeric status', async () => {
    const dataSource = makeDataSource({
      find: vi.fn(async () => {
        const err: any = new Error('refused');
        err.code = 'PERMISSION_DENIED';
        throw err;
      }),
    });
    setup(dataSource);

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-denied')).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });

  it('a genuine 200-with-zero-rows still renders the empty state AND the Upload button', async () => {
    setup(makeDataSource({ find: vi.fn(async () => []) }));

    // The empty state an upload-capable reader gets since the dense
    // attachments rows (objectstack#35602): one dashed line to drop on or
    // pick from.
    await waitFor(() => expect(document.querySelector('[data-attachments-empty]')).not.toBeNull());
    expect(screen.getByRole('button', { name: 'choose a file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
    expect(screen.queryByTestId('record-attachments-denied')).not.toBeInTheDocument();
  });

  // The PIN this file carried for a NON-authz failure ("still the empty
  // state") existed so that changing it would be a DELIBERATE act rather than
  // an accident. #4684 is that deliberate act: the assertion is rewritten
  // below, in `— unavailable vs empty list (#4684)`, where the same
  // `TypeError('Failed to fetch')` now has to reach the unavailable state.
  // What the pin protected — that no one widens this branch silently — is
  // preserved by replacing it with the stricter assertion, not by deleting it.
  it('a NON-authz failure no longer reaches the DENIED state (that split is authz-only)', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    // #4685's denied state is authorization-only and must not creep outward:
    // an outage is not a refusal, and "You don't have access" is the wrong
    // sentence for a user whose network dropped.
    expect(screen.queryByTestId('record-attachments-denied')).not.toBeInTheDocument();
    expect(
      screen.queryByText("You don't have access to these attachments."),
    ).not.toBeInTheDocument();
  });
});

/**
 * An UNLOADED list is not an empty one (#4684).
 *
 * The panel's `catch` split authorization out in #4685 and folded everything
 * else back into `setRows([])`, so a network failure, a 5xx and a 401 all
 * rendered "No attachments yet. Upload a file to get started." — an
 * affirmative claim about the record's contents from a panel that never got an
 * answer, over a record that may hold thousands of files. Same defect class as
 * #4269, one status over.
 *
 * The house rule these tests enforce landed twice before as a bug fix:
 * `HomeActionCenter` (#4235) may only say "You're all caught up" once the inbox
 * has ANSWERED, and an unloadable app list (#4300) is UNKNOWN rather than "no
 * default app".
 */
describe('RecordAttachmentsPanel — unavailable vs empty list (#4684)', () => {
  /** A dead connection: `fetch` rejects before any HTTP status exists. */
  function networkFailureSource() {
    return makeDataSource({
      find: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
  }

  it('THE DEFECT — a network failure renders the unavailable state, never "No attachments yet"', async () => {
    setup(networkFailureSource());

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    expect(
      screen.getByText("We couldn't load the attachments for this record."),
    ).toBeInTheDocument();
    // The empty state is reserved for a genuine 200-with-zero-rows.
    expect(document.querySelector('[data-attachments-empty]')).toBeNull();
  });

  it('a 5xx renders the unavailable state', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('Internal Server Error'), { httpStatus: 500 });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    expect(document.querySelector('[data-attachments-empty]')).toBeNull();
  });

  // A 401 is AUTHENTICATION, not authorization: the session expired, the user
  // is not forbidden. `isPermissionError` deliberately does not claim it (it
  // matches 403 / PERMISSION_DENIED / FORBIDDEN / an RLS denial), so it must
  // land in `unavailable` — where a Retry, after the session refreshes, is
  // exactly the right affordance — and never in the denied state, whose
  // sentence ("You don't have access") would be plainly wrong here.
  it('a 401 / AUTH_REQUIRED renders UNAVAILABLE, not the denied state', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('Authentication required'), {
            httpStatus: 401,
            code: 'AUTH_REQUIRED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('record-attachments-denied')).not.toBeInTheDocument();
    expect(document.querySelector('[data-attachments-empty]')).toBeNull();
  });

  it('withdraws the Upload affordance under an unloaded list', async () => {
    setup(networkFailureSource());

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    // Offering an upload against a list the panel could not reach is the same
    // over-assertion as the empty state it replaces.
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });

  // Same no-leak bar as the denied state (#2532 / #4685): the unavailable
  // state renders the i18n sentence and NOTHING sourced from the error.
  it('leaks nothing from the error — no status code, no server text, no host', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(
            new Error(
              'FetchError: request to https://internal-db.corp.example/api/v1/data/sys_attachment failed (ECONNREFUSED 10.4.7.19:5432)',
            ),
            { httpStatus: 503, code: 'UPSTREAM_UNAVAILABLE' },
          );
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    const panel = screen.getByTestId('record-attachments-panel');
    expect(panel.textContent).not.toMatch(/503/);
    expect(panel.textContent).not.toMatch(/ECONNREFUSED|10\.4\.7\.19/);
    expect(panel.textContent).not.toMatch(/internal-db\.corp\.example/);
    expect(panel.textContent).not.toMatch(/UPSTREAM_UNAVAILABLE|FetchError/);
    // A failed LIST is a state of the panel, not an error banner about
    // something the user did.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The affordance that separates `unavailable` from `denied`: an outage and a
  // lapsed session are both things a second attempt can genuinely fix, whereas
  // retrying a 403 just re-earns the same 403.
  it('offers a retry that re-reads the list and renders it once the read succeeds', async () => {
    const find = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce([ROW]);
    setup(makeDataSource({ find }));

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    expect(find).toHaveBeenCalledTimes(1);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    expect(find).toHaveBeenCalledTimes(2);
    // Recovery is complete: the unavailable state is gone and the Upload
    // affordance is back, because the panel now has an answer.
    expect(screen.queryByTestId('record-attachments-unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
  });

  it('a retry that fails again stays on the unavailable state', async () => {
    const find = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    setup(makeDataSource({ find }));

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(find).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument();
    expect(document.querySelector('[data-attachments-empty]')).toBeNull();
  });

  // The other three states must keep their own meaning — this card only
  // reassigns the branch that was lying.
  it('a 403 still renders the DENIED state, unchanged by this card', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('refused'), {
            httpStatus: 403,
            code: 'PERMISSION_DENIED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-denied')).toBeInTheDocument(),
    );
    expect(screen.getByText("You don't have access to these attachments.")).toBeInTheDocument();
    expect(screen.queryByTestId('record-attachments-unavailable')).not.toBeInTheDocument();
    // A denial is permanent for this caller: no Retry, unlike `unavailable`.
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('a genuine 200-with-zero-rows still renders the empty state AND the Upload button', async () => {
    setup(makeDataSource({ find: vi.fn(async () => []) }));

    // The empty state an upload-capable reader gets since the dense
    // attachments rows (objectstack#35602): one dashed line to drop on or
    // pick from.
    await waitFor(() => expect(document.querySelector('[data-attachments-empty]')).not.toBeNull());
    expect(screen.getByRole('button', { name: 'choose a file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument();
    expect(screen.queryByTestId('record-attachments-unavailable')).not.toBeInTheDocument();
  });

  it('a successful read still renders the rows', async () => {
    setup(makeDataSource());

    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    expect(screen.queryByTestId('record-attachments-unavailable')).not.toBeInTheDocument();
    expect(document.querySelector('[data-attachments-empty]')).toBeNull();
  });
});

/**
 * An api-disabled object is not an outage (#4693).
 *
 * `OBJECT_API_DISABLED` (404, `enable.apiEnabled: false`) and its sibling
 * `OBJECT_API_METHOD_NOT_ALLOWED` (405, the operation is absent from
 * `enable.apiMethods`) are pure functions of the object's metadata — no user,
 * no session, no request body — so every retry of every persona re-fetches
 * the identical refusal. Before this card both landed in `unavailable` and
 * offered a Retry that was guaranteed to change nothing: the same wrong
 * advice ("try again") `ListView`'s error panel already stopped giving for
 * list reads, one surface over. Classified with the shared `classifyLoadError`
 * (`@object-ui/react`, lifted out of `ListView.tsx`'s module scope for this
 * reuse), checked BEFORE the `denied`/`unavailable` split so it cannot be
 * shadowed by either.
 */
describe('RecordAttachmentsPanel — api-unavailable vs denied vs unavailable (#4693)', () => {
  it('renders api-unavailable for a 404 OBJECT_API_DISABLED, with no Retry', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('Object API is disabled'), {
            httpStatus: 404,
            code: 'OBJECT_API_DISABLED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-api-unavailable')).toBeInTheDocument(),
    );
    expect(
      screen.getByText('The attachments list is not available on this object.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('record-attachments-denied')).not.toBeInTheDocument();
    expect(screen.queryByTestId('record-attachments-unavailable')).not.toBeInTheDocument();
  });

  it('renders the same state for the 405 sibling OBJECT_API_METHOD_NOT_ALLOWED', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('Method not allowed'), {
            httpStatus: 405,
            code: 'OBJECT_API_METHOD_NOT_ALLOWED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-api-unavailable')).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('classifies on the code alone, with no numeric status', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          const err: any = new Error('disabled');
          err.code = 'OBJECT_API_DISABLED';
          throw err;
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-api-unavailable')).toBeInTheDocument(),
    );
  });

  it('withdraws the Upload affordance under api-unavailable', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('disabled'), {
            httpStatus: 404,
            code: 'OBJECT_API_DISABLED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-api-unavailable')).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
  });

  // Same no-leak bar as the other two failure states (#2532).
  it('leaks nothing from the error — no status code, no server text', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('Object API is disabled for att_case'), {
            httpStatus: 404,
            code: 'OBJECT_API_DISABLED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-api-unavailable')).toBeInTheDocument(),
    );
    const panel = screen.getByTestId('record-attachments-panel');
    expect(panel.textContent).not.toMatch(/404/);
    expect(panel.textContent).not.toMatch(/OBJECT_API_DISABLED/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // POSITIVE CONTROL: the sibling `unavailable` state (5xx / network) must
  // keep its Retry — this card narrows exactly one code pair, not the general
  // "read failed" case.
  it('CONTROL: a 500 still renders unavailable WITH a Retry, not api-unavailable', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('Internal Server Error'), { httpStatus: 500 });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-unavailable')).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByTestId('record-attachments-api-unavailable')).not.toBeInTheDocument();
  });

  // POSITIVE CONTROL: a genuine 403 still reaches `denied`, unaffected by the
  // new fork checked ahead of it.
  it('CONTROL: a 403 still renders denied, not api-unavailable', async () => {
    setup(
      makeDataSource({
        find: vi.fn(async () => {
          throw Object.assign(new Error('refused'), {
            httpStatus: 403,
            code: 'PERMISSION_DENIED',
          });
        }),
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId('record-attachments-denied')).toBeInTheDocument(),
    );
    expect(screen.queryByTestId('record-attachments-api-unavailable')).not.toBeInTheDocument();
  });
});

describe('RecordAttachmentsPanel — authenticated signed-URL download (#2970)', () => {
  it('fetches /files/:id/url with auth and opens the signed URL', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    // The declared envelope the route answers as of objectstack#3689 — the URL
    // moved from the top level down under `data`.
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: true, data: { url: '/api/v1/storage/_local/raw/tok123' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    await chooseRowAction(userEvent.setup(), 'Download');

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const calledUrl = String(fetchSpy.mock.calls[0][0]);
    expect(calledUrl).toContain('/api/v1/storage/files/f1/url?purpose=download');
    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/storage/_local/raw/tok123'),
        '_blank',
        'noopener,noreferrer',
      ),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('maps a 403 ATTACHMENT_DOWNLOAD_DENIED to friendly copy and does not open a tab', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'ATTACHMENT_DOWNLOAD_DENIED', message: 'You do not have access…' },
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    await chooseRowAction(userEvent.setup(), 'Download');

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "You don't have access to download this attachment.",
      ),
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('maps a 401 AUTH_REQUIRED to friendly copy', async () => {
    vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'AUTH_REQUIRED', message: 'Authentication required to download this file' },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    await chooseRowAction(userEvent.setup(), 'Download');

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Please sign in to download this attachment.'),
    );
  });

  // The console ships independently of the server it talks to, so it must keep
  // reading the PRE-objectstack#3675 body — code as a sibling of `error`, not a
  // field of it. Without this, pointing a new console at an older server turns
  // every gated download into the generic "Download failed (403)".
  it('still maps the legacy top-level `code` shape (older server)', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'You do not have access…', code: 'ATTACHMENT_DOWNLOAD_DENIED' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    await chooseRowAction(userEvent.setup(), 'Download');

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "You don't have access to download this attachment.",
      ),
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  // Same reasoning on the SUCCESS path (objectstack#3689): the route used to
  // answer a bare `{ url }` with no envelope at all. The reader takes both, so
  // whichever repo lands first, downloads keep working — and this pins that
  // tolerance as deliberate rather than incidental.
  it('still opens the legacy bare `{ url }` shape (older server)', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ url: '/api/v1/storage/_local/raw/legacy-tok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    await chooseRowAction(userEvent.setup(), 'Download');

    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/storage/_local/raw/legacy-tok'),
        '_blank',
        'noopener,noreferrer',
      ),
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

/**
 * Inside the ObjectStack mobile shell, when it announces `openFile`
 * (objectstack-ai/mobile `docs/HYBRID-SHELL.md`, "Files"): the row tap
 * fetches the signed URL with the Console's session as before, then fetches
 * the BYTES and hands them to the shell's `openFile`. Over the bridge's
 * 8 MiB, a failed byte fetch or a `bad_args` refusal keeps the browser path.
 * ⛔ The signed URL is a credential, so it never crosses the bridge.
 */
describe('RecordAttachmentsPanel — mobile shell openFile', () => {
  const GLOBAL = 'ObjectStackNative';
  const SIGNED = '/api/v1/storage/_local/raw/tok123';

  function installShell(opts: { capabilities?: string[]; refuse?: boolean } = {}) {
    const capabilities = opts.capabilities ?? ['openFile', 'share'];
    const openFile = vi.fn(async (_file: { base64: string; name: string; mime: string }) => {
      if (opts.refuse) throw Object.assign(new Error('Files cross the bridge up to 8 MB'), { code: 'bad_args' });
      return null;
    });
    const host = {
      version: 1,
      platform: 'ios',
      appVersion: '2.2.0',
      capabilities,
      safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
      has: (c: string) => capabilities.includes(c),
      openFile,
      openExternal: vi.fn(async () => null),
      share: vi.fn(async () => null),
      ready: vi.fn(),
      routeChanged: vi.fn(),
    };
    (window as unknown as Record<string, unknown>)[GLOBAL] = host;
    return host;
  }

  /** `/files/:id/url` answers the signed URL; the signed URL answers `bytes`. */
  function mockStorage(bytes: BlobPart = 'hello', type = 'application/pdf', bytesStatus = 200) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('/api/v1/storage/files/f1/url')) {
        return new Response(JSON.stringify({ success: true, data: { url: SIGNED } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(SIGNED)) return new Response(new Blob([bytes], { type }), { status: bytesStatus });
      throw new Error(`unexpected fetch ${url}`);
    });
  }

  async function tapDownload(rows: unknown[] = [ROW]) {
    setup(makeDataSource({ find: vi.fn(async () => rows) }));
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    await chooseRowAction(userEvent.setup(), 'Download');
  }

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)[GLOBAL];
  });

  it('hands the fetched bytes to openFile, never the URL, and opens no tab', async () => {
    const host = installShell();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchSpy = mockStorage();
    await tapDownload();

    await waitFor(() => expect(host.openFile).toHaveBeenCalledTimes(1));
    // "hello" in standard padded base64; the bridge file has exactly these keys.
    expect(host.openFile.mock.calls[0][0]).toEqual({ base64: 'aGVsbG8=', name: 'report.pdf', mime: 'application/pdf' });
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toEqual([
      expect.stringContaining('/api/v1/storage/files/f1/url'),
      expect.stringContaining(SIGNED),
    ]);
    expect(JSON.stringify(host.openFile.mock.calls)).not.toContain('tok123');
    expect(host.openExternal).not.toHaveBeenCalled();
    expect(host.share).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a row over 8 MiB keeps the browser path without fetching the bytes', async () => {
    const host = installShell();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchSpy = mockStorage();
    await tapDownload([{ ...ROW, size: 8 * 1024 * 1024 + 1 }]);

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.stringContaining(SIGNED), '_blank', 'noopener,noreferrer'));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(host.openFile).not.toHaveBeenCalled();
  });

  it('fetched bytes over 8 MiB keep the browser path', async () => {
    const host = installShell();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    mockStorage(new Uint8Array(8 * 1024 * 1024 + 1));
    await tapDownload([{ ...ROW, size: null }]);

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.stringContaining(SIGNED), '_blank', 'noopener,noreferrer'));
    expect(host.openFile).not.toHaveBeenCalled();
  });

  it('a bad_args refusal keeps the browser path', async () => {
    const host = installShell({ refuse: true });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    mockStorage();
    await tapDownload();

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.stringContaining(SIGNED), '_blank', 'noopener,noreferrer'));
    expect(host.openFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a failed byte fetch keeps the browser path', async () => {
    const host = installShell();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    mockStorage('nope', 'text/plain', 403);
    await tapDownload();

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.stringContaining(SIGNED), '_blank', 'noopener,noreferrer'));
    expect(host.openFile).not.toHaveBeenCalled();
  });

  it('CONTROL: an older shell without openFile fetches no bytes and opens the tab as today', async () => {
    const host = installShell({ capabilities: ['share'] });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchSpy = mockStorage();
    await tapDownload();

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.stringContaining(SIGNED), '_blank', 'noopener,noreferrer'));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(host.openFile).not.toHaveBeenCalled();
  });
});

/**
 * The upload attaches through the server's attach verb: the presigned upload's
 * own completion carries `attachTo` (`POST /api/v1/storage/upload/complete`),
 * and the server commits the file and writes its `sys_attachment` row as the
 * signed-in user. The panel never creates `sys_attachment` through the generic
 * data door, which refuses a member who may attach but cannot read `sys_file`.
 * Driven through the REAL ObjectStack upload adapter over a stubbed `fetch`.
 */
describe('RecordAttachmentsPanel — upload attaches through the upload’s own completion', () => {
  const ok = (data: unknown) =>
    new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });

  function stubStorage(complete: () => Response) {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
      calls.push({ url, method, body });
      if (url.endsWith('/api/v1/storage/upload/presigned')) {
        return ok({ uploadUrl: '/api/v1/storage/_local/raw/tok', method: 'PUT', fileId: 'f-new', headers: {} });
      }
      if (url.endsWith('/api/v1/storage/_local/raw/tok')) return ok({ key: 'attachments/f-new.pdf' });
      if (url.endsWith('/api/v1/storage/upload/complete')) return complete();
      throw new Error(`unexpected fetch ${method} ${url}`);
    });
    return { spy, calls };
  }

  async function uploadOne() {
    const dataSource = makeDataSource();
    const { container } = render(
      <RecordAttachmentsPanel objectName="att_case" recordId="r1" dataSource={dataSource} currentUserId="me" />,
    );
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.setup().upload(input, new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' }));
    return dataSource;
  }

  beforeEach(() => {
    fakeXhr({ auto: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('completes the upload with attachTo naming this record, and creates no sys_attachment through the data door', async () => {
    const { calls } = stubStorage(() => ok({ fileId: 'f-new', name: 'quote.pdf', attachmentId: 'a-new' }));
    const dataSource = await uploadOne();
    await waitFor(() => expect(dataSource.find).toHaveBeenCalledTimes(2)); // the list re-read after the attach
    const complete = calls.find((c) => c.url.endsWith('/upload/complete'));
    expect(complete).toMatchObject({
      method: 'POST',
      body: { fileId: 'f-new', attachTo: { parentObject: 'att_case', parentId: 'r1' } },
    });
    expect(calls.find((c) => c.url.endsWith('/upload/presigned'))?.body).toMatchObject({ scope: 'attachments' });
    expect(dataSource.create).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('maps the attach verb’s ATTACHMENT_PARENT_ACCESS refusal to the friendly copy', async () => {
    stubStorage(
      () =>
        new Response(
          JSON.stringify({ success: false, error: { code: 'ATTACHMENT_PARENT_ACCESS', message: 'Cannot attach to att_case/r1' } }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
    );
    const dataSource = await uploadOne();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent("You don't have access to attach files to this record."),
    );
    expect(dataSource.create).not.toHaveBeenCalled();
  });

  it('a completion that attached nothing is an error, never a silent success', async () => {
    stubStorage(() => ok({ fileId: 'f-new', name: 'quote.pdf' }));
    await uploadOne();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('did not attach it to this record'));
  });
});

describe('RecordAttachmentsPanel — the uploader column names other people\'s files (objectstack#35724)', () => {
  /** The list item rendering `fileName`. */
  const rowOf = (fileName: string): HTMLElement => {
    const li = screen.getByText(fileName).closest('li');
    if (!li) throw new Error(`no row for ${fileName}`);
    return li as HTMLElement;
  };

  it('the list read expands the uploader', async () => {
    const dataSource = makeDataSource();
    setup(dataSource);
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    expect(dataSource.find).toHaveBeenCalledWith(
      'sys_attachment',
      expect.objectContaining({ $expand: ['uploaded_by'] }),
    );
  });

  it('another user\'s file, expanded by a reader who may read that user, shows the uploader\'s name', async () => {
    setup(makeDataSource({ find: vi.fn(async () => [{ ...ROW, uploaded_by: { id: 'u-ada', name: 'Ada Lovelace' } }]) }));
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    expect(within(rowOf('report.pdf')).getByText('Ada Lovelace')).toBeInTheDocument();
  });

  it('a reader without user-read rights, served the bare id, sees no name and no id', async () => {
    setup(makeDataSource({ find: vi.fn(async () => [{ ...ROW, uploaded_by: 'u-ada' }]) }));
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());
    const row = rowOf('report.pdf');
    expect(row.textContent).not.toContain('u-ada');
    expect(row.textContent).not.toContain('Ada Lovelace');
    expect(row.querySelector('[title="u-ada"]')).toBeNull();
  });
});

describe('RecordAttachmentsPanel — Rename sends the new name to the rename door (objectstack#35724)', () => {
  const renameTo = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await chooseRowAction(user, 'Rename');
    const dialog = await screen.findByTestId('attachment-rename-dialog');
    const input = within(dialog).getByTestId('attachment-rename-input');
    await user.clear(input);
    await user.type(input, name);
    await user.click(within(dialog).getByTestId('attachment-rename-submit'));
  };

  it('PATCHes the attachment with the trimmed name, and the row shows the stored name', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { id: 'a1', file_name: 'Q3 report.pdf' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    const user = userEvent.setup();
    await renameTo(user, '  Q3 report.pdf ');

    await waitFor(() => expect(screen.getByText('Q3 report.pdf')).toBeInTheDocument());
    expect(screen.queryByText('report.pdf')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('attachment-rename-dialog')).not.toBeInTheDocument());
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(String(url)).toContain('/api/v1/attachments/a1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ file_name: 'Q3 report.pdf' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a refused rename keeps the old name and names the rule, and the dialog stays open', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, error: { code: 'RECORD_NOT_ACCESSIBLE', message: 'Cannot update attachment a1' } }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    await renameTo(userEvent.setup(), 'other.pdf');

    const dialog = await screen.findByTestId('attachment-rename-dialog');
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Only the uploader or someone who can edit this record may rename this attachment.',
      ),
    );
    expect(screen.queryByText('other.pdf')).not.toBeInTheDocument();
  });

  it('a blank name or the unchanged name cannot be saved, and nothing is sent', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    setup(makeDataSource());
    await waitFor(() => expect(screen.getByText('report.pdf')).toBeInTheDocument());

    const user = userEvent.setup();
    await chooseRowAction(user, 'Rename');
    const dialog = await screen.findByTestId('attachment-rename-dialog');
    const input = within(dialog).getByTestId('attachment-rename-input');
    const save = within(dialog).getByTestId('attachment-rename-submit');
    expect(input).toHaveValue('report.pdf');
    expect(save).toBeDisabled();
    await user.clear(input);
    await user.type(input, '   ');
    expect(save).toBeDisabled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#36442 — a row's name opens the file in the page. The preview
 * mints its link through the download's own door (`/files/:id/url`, with the
 * console's token), so a refused reader gets the download's own copy; the
 * download itself stays in the row's ⋮ menu.
 */
describe('RecordAttachmentsPanel — the name opens the in-page preview (objectstack#36442)', () => {
  const ROWS = [
    { ...ROW, id: 'a1', file_id: 'f1', file_name: 'report.pdf', mime_type: 'application/pdf' },
    { ...ROW, id: 'a2', file_id: 'f2', file_name: 'photo.png', mime_type: 'image/png' },
    { ...ROW, id: 'a3', file_id: 'f3', file_name: 'memo.docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  ];
  const signed = (id: string) =>
    new Response(JSON.stringify({ success: true, data: { url: `/api/v1/storage/_local/raw/tok-${id}` } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  it('clicking the name previews the file on the signed link the download mints', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => signed(String(input).match(/files\/(\w+)\/url/)![1]!));
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'report.pdf' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('iframe')?.getAttribute('src')).toContain('/api/v1/storage/_local/raw/tok-f1'));
    expect(String(fetchSpy.mock.calls[0]![0])).toContain('/api/v1/storage/files/f1/url?purpose=view');
    expect(within(dialog).getByText('1 / 3')).toBeInTheDocument();
  });

  it('next walks to the following row, with its own signed link', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => signed(String(input).match(/files\/(\w+)\/url/)![1]!));
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'report.pdf' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Next file' }));
    await waitFor(() =>
      expect((within(dialog).getByRole('img', { name: 'photo.png' }) as HTMLImageElement).getAttribute('src')).toContain('tok-f2'),
    );
    expect(within(dialog).getByText('2 / 3')).toBeInTheDocument();
  });

  it('a reader the download refuses is refused by the preview, with the same copy', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ success: false, error: { code: 'ATTACHMENT_DOWNLOAD_DENIED', message: 'no' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'photo.png' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent("You don't have access to download this attachment."),
    );
    expect(dialog.querySelector('img, iframe')).toBeNull();
    // Asked once: a refusal is not re-asked on every render.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  const refusal = (status: number, code: string) =>
    new Response(JSON.stringify({ success: false, error: { code, message: code } }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  it('on a server with no converter, a Word file offers the download only, and its download is the row menu\'s download', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/preview/url') ? refusal(404, 'PREVIEW_NOT_CONFIGURED') : signed(String(input).match(/files\/(\w+)\/url/)![1]!),
    );
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'memo.docx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(within(dialog).getByText('This file type cannot be previewed. Please download it.')).toBeInTheDocument());
    expect(within(dialog).queryByRole('alert')).toBeNull();
    // Only the preview door was asked; no download link was minted for the preview.
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining('/api/v1/storage/files/f3/preview/url')]);
    const view = dialog.querySelector('[data-preview-state="unsupported"]') as HTMLElement;
    await user.click(within(view).getByRole('button', { name: 'Download' }));
    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('tok-f3'), '_blank', 'noopener,noreferrer'),
    );
  });

  it('a Word file previews as the PDF copy the preview door mints, and its download is still the original', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/preview/url')) {
        return new Response(JSON.stringify({ success: true, data: { status: 'ready', url: '/api/v1/storage/_local/raw/copy-f3' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return signed(url.match(/files\/(\w+)\/url/)![1]!);
    });
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'memo.docx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('iframe')?.getAttribute('src')).toContain('/api/v1/storage/_local/raw/copy-f3'));
    await user.click(within(dialog).getAllByRole('button', { name: 'Download' })[0]!);
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('tok-f3'), '_blank', 'noopener,noreferrer'));
    expect(openSpy).not.toHaveBeenCalledWith(expect.stringContaining('copy-f3'), expect.anything(), expect.anything());
  });

  it('while the preview door makes the copy, the panel asks again and then frames it (objectstack#42570)', async () => {
    let asked = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (!String(input).includes('/preview/url')) return signed('f3');
      asked += 1;
      return asked === 1
        ? new Response(
            JSON.stringify({ success: true, data: { status: 'generating', retryAfterSeconds: 0.05, giveUpAfterSeconds: 40 } }),
            { status: 202, headers: { 'Content-Type': 'application/json' } },
          )
        : new Response(
            JSON.stringify({ success: true, data: { status: 'ready', url: '/api/v1/storage/_local/raw/copy-f3' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
    });
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'memo.docx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('iframe')?.getAttribute('src')).toContain('/api/v1/storage/_local/raw/copy-f3'));
    expect(asked).toBe(2);
  });

  it('a workbook the preview door cut to its first rows says so above the copy (objectstack#42573)', async () => {
    const book = {
      ...ROW,
      id: 'a4',
      file_id: 'f4',
      file_name: 'ledger.xlsx',
      mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/preview/url')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: { status: 'ready', url: '/api/v1/storage/_local/raw/copy-f4', truncation: { maxSheetRows: 1000, maxWorkbookRows: 10000 } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return signed(url.match(/files\/(\w+)\/url/)![1]!);
    });
    setup(makeDataSource({ find: vi.fn(async () => [...ROWS, book]) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'ledger.xlsx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('iframe')?.getAttribute('src')).toContain('/api/v1/storage/_local/raw/copy-f4'));
    expect(
      within(dialog).getByText('Showing the first 1000 rows of each sheet. Download the file for the full content.'),
    ).toBeInTheDocument();
  });

  it('a reader the download refuses is refused by the Office preview, with the download\'s copy', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => refusal(403, 'ATTACHMENT_DOWNLOAD_DENIED'));
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'memo.docx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent("You don't have access to download this attachment."),
    );
    expect(dialog.querySelector('iframe')).toBeNull();
  });

  it('the preview door\'s refusal draws its own state', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => refusal(422, 'PREVIEW_PASSWORD_PROTECTED'));
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'memo.docx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('[data-preview-state="password-protected"]')).not.toBeNull());
  });

  it('a server older than the preview door leaves a Word file download only', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).includes('/preview/url') ? new Response('Not Found', { status: 404 }) : signed('f3'),
    );
    setup(makeDataSource({ find: vi.fn(async () => ROWS) }));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'memo.docx' }));
    const dialog = await screen.findByTestId('file-preview-dialog');
    await waitFor(() => expect(dialog.querySelector('[data-preview-state="unsupported"]')).not.toBeNull());
  });

  it('the row menu still carries the download', async () => {
    setup(makeDataSource({ find: vi.fn(async () => [ROW]) }));
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'report.pdf' });
    await user.click(screen.getByRole('button', { name: /^More for / }));
    expect(await screen.findByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
  });
});

/**
 * objectstack#39274 — a drop or an Upload shows what is happening, through the
 * REAL ObjectStack upload adapter: a stubbed `fetch` answers the presigned
 * request and the completion, and a stand-in XHR carries the bytes so each
 * test drives a file's progress and its answer. The four states the card
 * describes, plus the cancel:
 *
 *   - while dragging files over the panel, a 「Drop to upload」 hint;
 *   - while a file uploads, its own row at the top of the list with its
 *     uploaded / total size, a progress bar, the percentage and a cancel, and
 *     the Upload button saying how many files upload, disabled;
 *   - when done, the list's row marked Uploaded and one toast for the batch;
 *   - on a failure, that file's row says why and offers Retry and Remove,
 *     while the other files carry on.
 */
describe('RecordAttachmentsPanel — the upload states (objectstack#39274)', () => {
  const ok = (data: unknown) =>
    new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });
  const refused = (status: number, code: string, message: string) =>
    new Response(JSON.stringify({ success: false, error: { code, message } }), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  let listed: Array<Record<string, unknown>>;
  let xhrs: ReturnType<typeof fakeXhr>;
  let presignAnswers: Record<string, Array<() => Response>>;
  let completed: string[];
  let completeBodies: Array<Record<string, unknown>>;
  let toastSuccess: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    listed = [ROW];
    completed = [];
    completeBodies = [];
    presignAnswers = {};
    xhrs = fakeXhr({ auto: false });
    toastSuccess = vi.spyOn(toast, 'success').mockImplementation(() => 'toast-id');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (url.endsWith('/upload/presigned')) {
        const name = body.filename as string;
        const scripted = presignAnswers[name]?.shift();
        if (scripted) return scripted();
        return ok({ uploadUrl: `/api/v1/storage/_local/raw/tok-${name}`, method: 'PUT', fileId: `f-${name}`, headers: {} });
      }
      if (url.endsWith('/upload/complete')) {
        const fileId = body.fileId as string;
        const name = fileId.slice(2);
        completed.push(name);
        completeBodies.push(body);
        listed = [
          { id: `a-${name}`, file_id: fileId, file_name: name, mime_type: 'application/pdf', size: 2048, uploaded_by: 'me' },
          ...listed,
        ];
        return ok({ fileId, name, attachmentId: `a-${name}` });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /**
   * Rendered under the console's own i18n, so the copy below is read from the
   * shipped packs, plural forms included, not from the inline defaults.
   */
  function renderPanel(language = 'en') {
    const dataSource = makeDataSource({ find: vi.fn(async () => [...listed]) });
    const result = render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <RecordAttachmentsPanel objectName="att_case" recordId="r1" dataSource={dataSource} currentUserId="me" />
      </I18nProvider>,
    );
    return { ...result, dataSource };
  }

  const fileOf = (name: string, size = 2048) => new File(['x'.repeat(size)], name, { type: 'application/pdf' });

  async function pick(container: HTMLElement, ...files: File[]) {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await userEvent.setup().upload(input, files);
  }

  /** The byte PUT of `name`, once the adapter has sent it. */
  async function xhrFor(name: string) {
    let found: (typeof xhrs)[number] | undefined;
    await waitFor(() => {
      found = xhrs.find((x) => x.url.endsWith(`tok-${name}`));
      expect(found).toBeTruthy();
    });
    return found!;
  }

  const uploadRow = (name: string) =>
    screen.getByText(name, { selector: '[data-attachment-upload] span' }).closest('[data-attachment-upload]') as HTMLElement;

  it('dragging files over the panel shows the drop hint, and leaving takes it away', async () => {
    renderPanel();
    await screen.findByText('report.pdf');
    const panel = screen.getByTestId('record-attachments-panel');

    // A dragged text selection is not a file: no hint.
    fireEvent.dragOver(panel, { dataTransfer: { types: ['text/plain'] } });
    expect(screen.queryByTestId('attachments-drop-hint')).not.toBeInTheDocument();

    fireEvent.dragOver(panel, { dataTransfer: { types: ['Files'] } });
    const hint = screen.getByTestId('attachments-drop-hint');
    expect(hint).toHaveTextContent('Drop to upload');
    expect(hint).toHaveTextContent('You can drop several files');

    fireEvent.dragLeave(panel, { relatedTarget: null });
    expect(screen.queryByTestId('attachments-drop-hint')).not.toBeInTheDocument();
  });

  it('a dropped file gets its own row at the top with size, bar and percentage, and the Upload button says so and is disabled', async () => {
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    const panel = screen.getByTestId('record-attachments-panel');
    fireEvent.drop(panel, { dataTransfer: { types: ['Files'], files: [fileOf('quote.pdf')] } });

    const row = await waitFor(() => uploadRow('quote.pdf'));
    // The row already says what kind of file it is; the bar, not a spinner,
    // says that it is moving (objectstack#46000).
    expect(row.querySelector('svg')).toHaveAttribute('data-file-kind', 'pdf');
    expect(row.querySelector('.animate-spin')).toBeNull();
    // Before the adapter reports anything the bar is indeterminate: no made-up percentage.
    expect(row.querySelector('[data-upload-percent]')).toBeNull();
    const button = screen.getByRole('button', { name: 'Uploading 1 file' });
    expect(button).toBeDisabled();

    (await xhrFor('quote.pdf')).progress(1024, 2048);
    await waitFor(() => expect(within(row).getByText('50%')).toBeInTheDocument());
    expect(within(row).getByText('1.0 KB / 2.0 KB')).toBeInTheDocument();
    expect(within(row).getByRole('progressbar', { name: 'Upload progress of quote.pdf' })).toHaveAttribute('aria-valuenow', '50');
    expect(within(row).getByRole('button', { name: 'Cancel uploading quote.pdf' })).toBeInTheDocument();
    // The row sits above the list's own rows.
    const items: Element[] = Array.from(container.querySelectorAll('li'));
    expect(items.indexOf(row)).toBeLessThan(items.findIndex((li) => li.textContent?.includes('report.pdf')));
  });

  it('when the files are attached, their list rows are marked Uploaded and one toast counts the batch', async () => {
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'), fileOf('scan.pdf'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Uploading 2 files' })).toBeDisabled());

    (await xhrFor('quote.pdf')).respond(200);
    await waitFor(() => expect(completed).toEqual(['quote.pdf']));
    // One file still uploads: no toast yet, and the button counts what is left.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Uploading 1 file' })).toBeDisabled());
    expect(toastSuccess).not.toHaveBeenCalled();

    (await xhrFor('scan.pdf')).respond(200);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('2 attachments uploaded'));
    expect(toastSuccess).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(container.querySelector('[data-attachment-upload]')).toBeNull());
    for (const name of ['quote.pdf', 'scan.pdf']) {
      const listRow = screen.getByRole('button', { name }).closest('[data-attachment-row]') as HTMLElement;
      expect(within(listRow).getByText('Uploaded')).toBeInTheDocument();
    }
    const oldRow = screen.getByRole('button', { name: 'report.pdf' }).closest('[data-attachment-row]') as HTMLElement;
    expect(within(oldRow).queryByText('Uploaded')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();
  });

  it('a single file reads "1 attachment uploaded"', async () => {
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'));
    (await xhrFor('quote.pdf')).respond(200);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('1 attachment uploaded'));
  });

  it('the zh-CN pack names the uploading count and the batch', async () => {
    const { container } = renderPanel('zh-CN');
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'));
    await waitFor(() => expect(screen.getByRole('button', { name: '正在上传 1 个文件' })).toBeDisabled());
    (await xhrFor('quote.pdf')).respond(200);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('已上传 1 个附件'));
  });

  it('a file over the size limit fails in its own red row with Retry and Remove, while the other file completes', async () => {
    presignAnswers['huge.zip'] = [() => refused(413, 'PAYLOAD_TOO_LARGE', 'The declared file size is 999999999 bytes')];
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('huge.zip'), fileOf('quote.pdf'));

    const failed = await waitFor(() => {
      const row = uploadRow('huge.zip');
      expect(row).toHaveAttribute('data-attachment-upload', 'failed');
      return row;
    });
    expect(within(failed).getByRole('alert')).toHaveTextContent('This file is over the size limit.');
    // A failed row keeps its alert mark, not the file's type (objectstack#46000).
    expect(failed.querySelector('svg')).toHaveClass('lucide-circle-alert');
    expect(within(failed).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(failed).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    // The failed file does not count as uploading; the other one carries on.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Uploading 1 file' })).toBeDisabled());

    (await xhrFor('quote.pdf')).respond(200);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('1 attachment uploaded'));
    expect(completed).toEqual(['quote.pdf']);
    expect(uploadRow('huge.zip')).toHaveAttribute('data-attachment-upload', 'failed');

    await userEvent.setup().click(within(failed).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('huge.zip')).not.toBeInTheDocument());
  });

  it('Retry sends the failed file again, and it completes', async () => {
    presignAnswers['flaky.pdf'] = [() => refused(503, 'UNAVAILABLE', 'try later')];
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('flaky.pdf'));

    const failed = await waitFor(() => {
      const row = uploadRow('flaky.pdf');
      expect(row).toHaveAttribute('data-attachment-upload', 'failed');
      return row;
    });
    await userEvent.setup().click(within(failed).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(uploadRow('flaky.pdf')).toHaveAttribute('data-attachment-upload', 'uploading'));
    (await xhrFor('flaky.pdf')).respond(200);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('1 attachment uploaded'));
    expect(completed).toEqual(['flaky.pdf']);
    // One file, one row: the failed row became the list's row, not a second one.
    await waitFor(() => expect(container.querySelector('[data-attachment-upload]')).toBeNull());
    expect(screen.getAllByText('flaky.pdf')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'flaky.pdf' }).closest('[data-attachment-row]')).not.toBeNull();
  });

  it('once every byte is sent the cancel goes away, and the completing upload lands', async () => {
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'));
    const xhr = await xhrFor('quote.pdf');
    xhr.progress(1024, 2048);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel uploading quote.pdf' })).toBeInTheDocument());

    // The bytes are all sent; the completion may already be attaching the file.
    xhr.progress(2048, 2048);
    await waitFor(() => expect(within(uploadRow('quote.pdf')).getByText('100%')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Cancel uploading quote.pdf' })).not.toBeInTheDocument();

    xhr.respond(200);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('1 attachment uploaded'));
    expect(xhr.aborted).toBe(false);
    expect(completed).toEqual(['quote.pdf']);
  });

  it('moving to another record does not abort: the file attaches to the record it was dropped on, and the new record shows no row and is not re-read', async () => {
    const dataSource = makeDataSource({ find: vi.fn(async () => [...listed]) });
    const panelFor = (recordId: string) => (
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <RecordAttachmentsPanel objectName="att_case" recordId={recordId} dataSource={dataSource} currentUserId="me" />
      </I18nProvider>
    );
    const { container, rerender } = render(panelFor('r1'));
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'));
    const xhr = await xhrFor('quote.pdf');
    xhr.progress(512, 2048);

    rerender(panelFor('r2'));
    expect(xhr.aborted).toBe(false);
    await waitFor(() => expect(container.querySelector('[data-attachment-upload]')).toBeNull());
    await waitFor(() =>
      expect(dataSource.find).toHaveBeenLastCalledWith(
        'sys_attachment',
        expect.objectContaining({ $filter: { parent_object: 'att_case', parent_id: 'r2' } }),
      ),
    );
    const readsOnR2 = dataSource.find.mock.calls.length;
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();

    // The late answer attaches the file to r1, the record it was dropped on.
    xhr.respond(200);
    await waitFor(() => expect(completed).toEqual(['quote.pdf']));
    expect(completeBodies[0]).toMatchObject({ attachTo: { parentObject: 'att_case', parentId: 'r1' } });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('1 attachment uploaded'));
    // r2 shows no row for it and is not re-read.
    expect(container.querySelector('[data-attachment-upload]')).toBeNull();
    expect(dataSource.find).toHaveBeenCalledTimes(readsOnR2);
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();
  });

  it('closing the panel does not abort: a late answer still attaches the file to its record', async () => {
    const { container, unmount, dataSource } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'));
    const xhr = await xhrFor('quote.pdf');
    const reads = dataSource.find.mock.calls.length;
    unmount();
    expect(xhr.aborted).toBe(false);

    xhr.respond(200);
    await waitFor(() => expect(completed).toEqual(['quote.pdf']));
    expect(completeBodies[0]).toMatchObject({ attachTo: { parentObject: 'att_case', parentId: 'r1' } });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('1 attachment uploaded'));
    expect(dataSource.find).toHaveBeenCalledTimes(reads);
  });

  it('cancel stops the bytes, takes the row away and completes nothing', async () => {
    const { container } = renderPanel();
    await screen.findByText('report.pdf');
    await pick(container, fileOf('quote.pdf'));
    const xhr = await xhrFor('quote.pdf');
    xhr.progress(512, 2048);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel uploading quote.pdf' }));
    expect(xhr.aborted).toBe(true);
    await waitFor(() => expect(container.querySelector('[data-attachment-upload]')).toBeNull());
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();
    expect(completed).toEqual([]);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

// The browser is in UTC, the zone the suite runs in; the workspace is in Shanghai.
describe('RecordAttachmentsPanel — the upload day in the workspace zone (objectstack#43356)', () => {
  it('moves to the workspace’s day when the zone arrives; a value that is not a time stays empty', async () => {
    const dataSource = makeDataSource({
      find: vi.fn(async () => [
        { ...ROW, created_at: '2020-12-31T21:04:05.000Z' },
        { ...ROW, id: 'a2', file_name: 'notes.pdf', created_at: 'some day' },
      ]),
    });
    const panel = (timezone: string | undefined) => (
      <LocalizationProvider value={{ locale: 'en-US', timezone }}>
        <RecordAttachmentsPanel objectName="att_case" recordId="r1" dataSource={dataSource as any} currentUserId="me" />
      </LocalizationProvider>
    );
    const view = render(panel(undefined));
    const row = async (name: string) => (await screen.findByText(name)).closest('li');
    expect(await row('report.pdf')).toHaveTextContent('Dec 31, 2020');
    view.rerender(panel('Asia/Shanghai'));
    expect(await row('report.pdf')).toHaveTextContent('Jan 1, 2021');
    expect(await row('notes.pdf')).not.toHaveTextContent(/some day|Invalid|—/);
  });
});

/** objectstack#46000: a row's icon says what kind of file it is. */
describe('RecordAttachmentsPanel: file type icons (objectstack#46000)', () => {
  it('a row draws the icon of its type, and the name decides when the type says nothing', async () => {
    const OOXML = 'application/vnd.openxmlformats-officedocument';
    const FILES: Array<[name: string, type: string | null, kind: string]> = [
      ['contract.docx', `${OOXML}.wordprocessingml.document`, 'word'],
      ['budget.xlsx', `${OOXML}.spreadsheetml.sheet`, 'spreadsheet'],
      ['pitch.pptx', `${OOXML}.presentationml.presentation`, 'presentation'],
      ['invoice.pdf', 'application/pdf', 'pdf'],
      ['letter.docx', 'application/octet-stream', 'word'],
      ['deck.pptx', null, 'presentation'],
      ['model.step', 'model/step', 'other'],
    ];
    const rows = FILES.map(([file_name, mime_type], i) => ({ ...ROW, id: `a${i}`, file_id: `f${i}`, file_name, mime_type }));
    setup(makeDataSource({ find: vi.fn(async () => rows) }));
    for (const [name, , kind] of FILES) {
      const row = (await screen.findByRole('button', { name })).closest('[data-attachment-row]')!;
      const icon = row.querySelector('svg')!;
      expect(icon).toHaveAttribute('data-file-kind', kind);
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    }
  });
});
