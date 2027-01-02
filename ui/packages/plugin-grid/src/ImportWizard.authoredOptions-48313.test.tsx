/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The preview takes an option by the label its author wrote, in a console of
 * another language (objectstack#48313). The fields arrive translated and the
 * server's import takes both labels, so the wizard reads the authored ones.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';

type WizardField = React.ComponentProps<typeof ImportWizard>['fields'][number];

const FIELDS: WizardField[] = [
  { name: 'title', label: '名称', type: 'text' },
  { name: 'status', label: '状态', type: 'select', options: [{ label: '已暂停', value: 'on_hold' }, { label: '进行中', value: 'active' }] },
];
const AUTHORED = {
  name: 'project',
  fields: {
    title: { type: 'text', label: 'Title' },
    status: { type: 'select', label: 'Status', options: [{ label: 'On Hold', value: 'on_hold' }, { label: 'Active', value: 'active' }] },
  },
};
const ROWS = 'title\tstatus\nA\tOn Hold\nB\t进行中\nC\tBogus';

/** Opens the preview of ROWS over `dataSource` and answers the import button. */
async function preview(dataSource: Record<string, unknown>, fields = FIELDS) {
  render(<ImportWizard objectName="project" fields={fields} dataSource={dataSource as never} open onOpenChange={() => {}} />);
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? ROWS : '') };
  act(() => { window.dispatchEvent(evt); });
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  return screen.findByTestId('import-run-btn');
}

afterEach(() => vi.restoreAllMocks());

describe('ImportWizard: options by their authored label (objectstack#48313)', () => {
  it('counts a row that names the option by either label, and still refuses an unknown one', async () => {
    const getAuthoredObjectSchema = vi.fn().mockResolvedValue(AUTHORED);
    const button = await preview({ importRecords: vi.fn(), getAuthoredObjectSchema });
    await waitFor(() => expect(button).toHaveTextContent('Import 2 Rows'));
    expect(screen.getByTestId('import-preview-cell-0-1')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByTestId('import-preview-cell-2-1')).toHaveAttribute('aria-invalid', 'true');
    expect(getAuthoredObjectSchema.mock.calls).toEqual([['project']]);
  });

  it('keeps to the served labels when the authored ones cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const button = await preview({
      importRecords: vi.fn(),
      getAuthoredObjectSchema: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('authored option labels'), expect.any(Error)));
    expect(button).toHaveTextContent('Import 1 Row');
  });

  it('asks for nothing when no field has options', async () => {
    const getAuthoredObjectSchema = vi.fn().mockResolvedValue(AUTHORED);
    await preview({ importRecords: vi.fn(), getAuthoredObjectSchema }, [FIELDS[0]]);
    expect(getAuthoredObjectSchema).not.toHaveBeenCalled();
  });
});
