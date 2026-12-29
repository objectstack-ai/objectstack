/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { ListView } from '../ListView';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';

/**
 * Regression: a 403 from the data source used to render the same
 * "check your connection" panel as a genuine network failure — a permission
 * denial and an outage were indistinguishable, sending users (and ops) to
 * debug their network while the server was correctly denying access.
 * The error panel must classify by HTTP status / error code.
 *
 * The same mistake was still being made one status code over. A **400** is the
 * server saying it understood the request and will never accept it — a stored
 * filter it cannot parse (objectstack#4121 now returns `INVALID_FILTER`), or an
 * unsupported `$`-parameter. Retrying resends the identical bad request, so
 * "check your connection and try again" is advice that cannot work.
 */

const schema: ListViewSchema = {
  type: 'list-view',
  objectName: 'account',
  fields: ['name'],
};

function renderFailing(error: unknown) {
  const ds = {
    find: vi.fn().mockRejectedValue(error),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };
  return render(
    <SchemaRendererProvider dataSource={ds as any}>
      <ListView schema={schema} dataSource={ds as any} />
    </SchemaRendererProvider>,
  );
}

async function errorState(container: HTMLElement): Promise<HTMLElement> {
  await waitFor(() => {
    expect(container.querySelector('[data-testid="list-error-state"]')).not.toBeNull();
  });
  return container.querySelector('[data-testid="list-error-state"]') as HTMLElement;
}

describe('ListView – load-error classification', () => {
  it('renders the permission-denied panel for a 403 (httpStatus)', async () => {
    const err = Object.assign(new Error('Forbidden'), { httpStatus: 403 });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('forbidden');
    expect(panel.textContent).toMatch(/permission|access/i);
    expect(panel.textContent).not.toMatch(/connection/i);
  });

  it('classifies a PERMISSION_DENIED error code without a numeric status', async () => {
    const err = Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED' });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('forbidden');
  });

  it('classifies a status embedded in the message text ("HTTP 403 …")', async () => {
    const { container } = renderFailing(new Error('ApiDataSource: HTTP 403 Forbidden — {}'));
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('forbidden');
  });

  it('renders the sign-in panel for a 401', async () => {
    const err = Object.assign(new Error('Unauthorized'), { httpStatus: 401 });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('unauthorized');
  });

  it('keeps the connection copy for a plain network failure', async () => {
    const { container } = renderFailing(new TypeError('Failed to fetch'));
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('network');
    expect(panel.textContent).toMatch(/connection/i);
  });

  it('renders the rejected-query panel for a 400, not the connection copy', async () => {
    const err = Object.assign(new Error('Malformed $filter'), { httpStatus: 400 });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
    expect(panel.textContent).toMatch(/filter|query/i);
    // The advice that cannot work: retrying resends the same bad request.
    expect(panel.textContent).not.toMatch(/connection/i);
  });

  it('classifies the server\u2019s INVALID_FILTER code without a numeric status', async () => {
    // objectstack#4121 — a `$filter` array that is not a filter AST.
    const err = Object.assign(new Error('Malformed $filter'), { code: 'INVALID_FILTER' });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
  });

  it('classifies UNSUPPORTED_QUERY_PARAM the same way', async () => {
    const err = Object.assign(new Error('Unsupported query parameter(s): $bogus'), {
      code: 'UNSUPPORTED_QUERY_PARAM',
    });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
  });

  it('classifies a 400 embedded in the message text', async () => {
    const { container } = renderFailing(new Error('ApiDataSource: HTTP 400 Bad Request — {}'));
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
  });

  /**
   * objectui#4408 — the `enable`-block denials. Both are pure functions of the
   * object's metadata (`apiAccessDenialFromEnable`), so they are permanent,
   * identical for every persona, and unaffected by any retry. Neither the
   * network copy ("check your connection") nor the permission copy ("ask your
   * administrator for access") is true of them, and the empty state — what the
   * 404 half used to reach, because the adapter degraded it to zero rows — is
   * the furthest from true of all.
   */
  describe('enable-block API denials (#4408)', () => {
    it('renders the cannot-work panel for a 404 OBJECT_API_DISABLED', async () => {
      const err = Object.assign(new Error('Object API is disabled'), {
        httpStatus: 404,
        code: 'OBJECT_API_DISABLED',
      });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe('api-disabled');
      // Says the object is not exposed through the API…
      expect(panel.textContent).toMatch(/API/);
      // …and tells neither of the lies this kind exists to stop: the network
      // is fine, and the list is not merely unpopulated.
      expect(panel.textContent).not.toMatch(/connection/i);
      expect(panel.textContent).not.toMatch(/no records|nothing here|no items/i);
      // It must not read as a permission the user could be granted either. The
      // copy names that distinction explicitly rather than omitting the word,
      // so this asserts the disclaimer, not the absence of the term — and it
      // must not be the forbidden panel's copy.
      expect(panel.textContent).toMatch(/not a permission/i);
      expect(panel.textContent).not.toMatch(/don’t have permission|contact your administrator if you think/i);
    });

    it('renders the same panel for the 405 sibling OBJECT_API_METHOD_NOT_ALLOWED', async () => {
      const err = Object.assign(new Error('Method not allowed'), {
        httpStatus: 405,
        code: 'OBJECT_API_METHOD_NOT_ALLOWED',
      });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe('api-disabled');
    });

    it('classifies on the code alone, with no numeric status', async () => {
      // The raw `$expand`/`$search` branch used to drop the code entirely; the
      // status can never carry this verdict on its own, so the code is what is
      // asserted here.
      const err = Object.assign(new Error('denied'), { code: 'OBJECT_API_DISABLED' });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe('api-disabled');
    });

    it('offers no Retry — every retry re-fetches the identical refusal', async () => {
      const err = Object.assign(new Error('Object API is disabled'), {
        httpStatus: 404,
        code: 'OBJECT_API_DISABLED',
      });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.querySelector('[data-testid="list-error-retry"]')).toBeNull();
    });

    it('CONTROL: a bare 404 with no code is NOT an enable-block denial', async () => {
      // A missing record or a collection this backend doesn't have. Status
      // alone must never reach the api-disabled copy, or every 404 in the
      // product starts claiming the object was switched off.
      const err = Object.assign(new Error('Not found'), { httpStatus: 404 });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).not.toBe('api-disabled');
      expect(panel.getAttribute('data-error-kind')).toBe('network');
    });

    it('CONTROL: RECORD_NOT_FOUND / OBJECT_NOT_FOUND are not enable-block denials', async () => {
      for (const code of ['RECORD_NOT_FOUND', 'OBJECT_NOT_FOUND']) {
        const err = Object.assign(new Error('missing'), { httpStatus: 404, code });
        const { container } = renderFailing(err);
        const panel = await errorState(container);
        expect(panel.getAttribute('data-error-kind')).not.toBe('api-disabled');
      }
    });

    it('CONTROL: a 403 still classifies as forbidden, not api-disabled', async () => {
      const err = Object.assign(new Error('Forbidden'), {
        httpStatus: 403,
        code: 'PERMISSION_DENIED',
      });
      const { container } = renderFailing(err);
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe('forbidden');
    });
  });

  it('still prefers 403/401 over the 400 branch', async () => {
    // Ordering guard: a permission denial must never read as a bad request.
    for (const [status, kind] of [[403, 'forbidden'], [401, 'unauthorized']] as const) {
      const { container } = renderFailing(Object.assign(new Error('x'), { httpStatus: status }));
      const panel = await errorState(container);
      expect(panel.getAttribute('data-error-kind')).toBe(kind);
    }
  });
});

/**
 * objectstack#29704 — a read the server ANSWERED with a code and a sentence
 * reached this panel as kind `network` (no special verdict for a 404
 * `OBJECT_NOT_FOUND` or an explained 500) and told the person to check their
 * connection. The panel now quotes the server and names its code; the network
 * sentence stays for a request that got no answer. The rule is the shared
 * `answeredLoadFailure` (`@object-ui/react`), which the record page reads too.
 */
describe('ListView – a load error the server answered shows its code and sentence (objectstack#29704)', () => {
  it("shows a 404 OBJECT_NOT_FOUND's sentence and code, not the network sentence", async () => {
    // The adapter's raw read path: the envelope's message, its status and code.
    const err = Object.assign(new Error("Object 'qazh_q_zh' is not registered"), {
      status: 404,
      code: 'OBJECT_NOT_FOUND',
    });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('network');
    expect(panel.textContent).toContain("Object 'qazh_q_zh' is not registered");
    expect(panel.querySelector('[data-testid="list-error-code"]')?.textContent).toBe('OBJECT_NOT_FOUND');
    expect(panel.textContent).not.toMatch(/connection/i);
    // A failure a retry can change: Retry stays.
    expect(panel.querySelector('[data-testid="list-error-retry"]')).not.toBeNull();
  });

  it('quotes the JSON body a transport embedded in an answered 500, with no code when it named none', async () => {
    const { container } = renderFailing(
      new Error('ApiDataSource: HTTP 500 Internal Server Error — {"error":"The database is restarting"}'),
    );
    const panel = await errorState(container);
    expect(panel.textContent).toContain('The database is restarting');
    expect(panel.querySelector('[data-testid="list-error-code"]')).toBeNull();
    expect(panel.textContent).not.toMatch(/connection/i);
  });

  it('CONTROL: a request that got no answer keeps the network sentence and shows no code', async () => {
    const { container } = renderFailing(new TypeError('Failed to fetch'));
    const panel = await errorState(container);
    expect(panel.textContent).toMatch(/Check your connection and try again/);
    expect(panel.textContent).not.toContain('Failed to fetch');
    expect(panel.querySelector('[data-testid="list-error-code"]')).toBeNull();
  });

  it('CONTROL: a refused read keeps its fixed sentence and shows no server text', async () => {
    const err = Object.assign(new Error('Row-level policy sales_only denied read on account'), {
      httpStatus: 403,
      code: 'PERMISSION_DENIED',
    });
    const { container } = renderFailing(err);
    const panel = await errorState(container);
    expect(panel.textContent).not.toContain('sales_only');
    expect(panel.querySelector('[data-testid="list-error-code"]')).toBeNull();
  });
});

/**
 * objectstack#31893 — a `400 INVALID_FIELD` names the refused field, and the
 * column that asked for it. The reported view (cloud#4074) has a column
 * `cost_total` over `ai_traces`, whose field is `total_cost`; the panel said
 * only "This view's query was rejected".
 *
 * The field is read from the answer's structured `details.field`, which both
 * list read paths carry: `@objectstack/client` keeps the flat body on
 * `details`, and the adapter's raw `$expand`/`$search` branch does the same
 * (pinned in `@object-ui/data-objectstack`'s `apiAccessDenied.test.ts`). The
 * server's sentence is never read for it.
 */
describe('ListView – a refused field is named, with its column (objectstack#31893)', () => {
  const SENTENCE = "Unknown field 'cost_total' on object 'ai_traces'. Did you mean 'total_cost'?";
  const BODY = { error: SENTENCE, code: 'INVALID_FIELD', field: 'cost_total', object: 'ai_traces' };
  const OBJECT = {
    name: 'ai_traces',
    label: 'AI trace',
    fields: {
      name: { name: 'name', type: 'text', label: 'Name' },
      total_cost: { name: 'total_cost', type: 'currency', label: 'Total cost' },
    },
  };

  /** `@objectstack/client`'s throw: code, httpStatus, and the flat body on `details`. */
  function clientPathError(body: Record<string, unknown> = BODY) {
    return Object.assign(new Error(String(body.error)), {
      code: body.code, httpStatus: 400, details: body,
    });
  }

  /** The adapter's raw `$expand`/`$search` throw: status, code, httpStatus, `details`. */
  function rawPathError(body: Record<string, unknown> = BODY) {
    return Object.assign(new Error(String(body.error)), {
      status: 400, code: body.code, httpStatus: 400, details: body,
    });
  }

  function mount(error: unknown, columns: unknown[], props: Record<string, unknown> = {}) {
    const ds = {
      find: vi.fn().mockRejectedValue(error),
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getObjectSchema: vi.fn(async () => OBJECT),
    };
    const view = { type: 'list-view', objectName: 'ai_traces', columns } as unknown as ListViewSchema;
    return render(
      <SchemaRendererProvider dataSource={ds as any}>
        <ListView schema={view} dataSource={ds as any} {...props} />
      </SchemaRendererProvider>,
    );
  }

  const REPORTED_COLUMNS = [{ field: 'name' }, { field: 'cost_total', label: 'Cost total' }];

  it('the cost_total repro (client path) names the column by its label, the field and the object', async () => {
    const { container } = mount(clientPathError(), REPORTED_COLUMNS);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
    expect(panel.textContent).toContain('The column “Cost total” shows the field “cost_total”');
    expect(panel.textContent).toContain('AI trace');
    // The panel is the console's own sentence, not the server's.
    expect(panel.textContent).not.toContain(SENTENCE);
    // Retry stays: a 400 keeps the button, as every rejected panel does.
    expect(container.querySelector('[data-testid="list-error-retry"]')).not.toBeNull();
  });

  it('the cost_total repro (raw $expand/$search path shape) reads the same', async () => {
    const { container } = mount(rawPathError(), REPORTED_COLUMNS);
    const panel = await errorState(container);
    expect(panel.textContent).toContain('The column “Cost total” shows the field “cost_total”');
  });

  it('a column with no authored label is named by its field', async () => {
    const { container } = mount(clientPathError(), ['name', 'cost_total']);
    const panel = await errorState(container);
    expect(panel.textContent).toContain('The column “cost_total” shows the field “cost_total”');
  });

  it('a refused field that is not a column is named alone, with the filter remedy', async () => {
    const body = { ...BODY, field: 'stage', error: "Query parameter 'filter' filters on 'stage'" };
    const { container } = mount(clientPathError(body), REPORTED_COLUMNS);
    const panel = await errorState(container);
    expect(panel.textContent).toContain('This view’s query names the field “stage”');
    expect(panel.textContent).toMatch(/Clearing the filters/);
    expect(panel.textContent).not.toMatch(/The column/);
  });

  it('CONTROL: another 400 keeps the generic rejected copy, even with a field in its body', async () => {
    const body = { error: 'Malformed filter', code: 'INVALID_FILTER', field: 'cost_total' };
    const { container } = mount(clientPathError(body), REPORTED_COLUMNS);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
    expect(panel.textContent).toContain('could not process this view’s filter or query options');
    expect(panel.textContent).not.toContain('cost_total');
  });

  it('CONTROL: an INVALID_FIELD that names no field keeps the generic rejected copy', async () => {
    const body = { error: SENTENCE, code: 'INVALID_FIELD', object: 'ai_traces' };
    const { container } = mount(clientPathError(body), REPORTED_COLUMNS);
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
    expect(panel.textContent).toContain('could not process this view’s filter or query options');
    // The sentence names the field, and is still never read for it.
    expect(panel.textContent).not.toContain('Cost total');
  });

  it('CONTROL: with a search term, an INVALID_FIELD keeps the search path (the server’s sentence)', async () => {
    const { container } = mount(clientPathError(), REPORTED_COLUMNS, { initialSearchTerm: 'Dune' });
    const panel = await errorState(container);
    expect(panel.getAttribute('data-error-kind')).toBe('rejected');
    expect(panel.textContent).toContain(SENTENCE);
    expect(panel.textContent).not.toMatch(/The column/);
  });
});
