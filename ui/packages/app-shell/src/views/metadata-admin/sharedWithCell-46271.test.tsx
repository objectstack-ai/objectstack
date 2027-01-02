// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#46271: the list of the apps' sharing rules says that a rule shares only within the record's company. */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import { registerBuiltinAnchors } from './anchors';
import { resolveResourceConfig } from './registry';
// What the cell loads lazily, paid at collection (check:test-source-alias).
import './sharedWithCell';
import '../widget-ref-cells/WidgetRefCellFaces';
// The source's own dynamic import, paid at collection (check:test-source-alias).
import '@object-ui/plugin-detail';

const WITHIN = "Only within the record's company";
const FIELDS = {
  recipient_type: { type: 'select', options: [{ value: 'position', label: 'Position' }] },
  within_record_company: { type: 'boolean', label: WITHIN },
};
const RULES = { name: 'sys_sharing_rule', fields: FIELDS };
const SOURCE = { getObjectSchema: async () => RULES };
const STORE = { ensureType: async (type: string) => (type === 'object' ? [RULES] : []) };

afterEach(cleanup);
registerBuiltinAnchors();

const cellOf = (sharedWith: unknown) => {
  const draw = resolveResourceConfig('sharing_rule').listCells?.sharedWith?.render;
  render(
    <MetadataCtx.Provider value={STORE as never}>
      <SchemaRendererProvider dataSource={SOURCE as never}>
        <p data-testid="cell">{draw?.(sharedWith, { name: 'rule', object: 'deal', sharedWith })}</p>
      </SchemaRendererProvider>
    </MetadataCtx.Provider>,
  );
  return screen.getByTestId('cell');
};

describe('the Shared with cell of a declared sharing rule', () => {
  it('says that a rule by position shares only within the record\'s company', async () => {
    const cell = cellOf({ type: 'position', value: 'manager', withinRecordCompany: true });
    await waitFor(() => expect(cell).toHaveTextContent(`manager${WITHIN}`));
  });

  it.each([[{ type: 'position', value: 'manager' }], [{ type: 'position', value: 'manager', withinRecordCompany: false }]])(
    '%j says no word of it',
    async (sharedWith) => {
      const cell = cellOf(sharedWith);
      await waitFor(() => expect(cell).toHaveTextContent('Positionmanager'));
      expect(cell).not.toHaveTextContent(WITHIN);
    },
  );

  it('a rule that declares nobody draws the empty mark', async () => {
    const cell = cellOf(undefined);
    await waitFor(() => expect(cell).toHaveTextContent('—'));
  });
});
