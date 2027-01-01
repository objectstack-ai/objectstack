// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field:record-company-choice`: the company a webhook is limited to, as the
 * field's own lookup without the top unit of a group (objectstack#46268).
 *
 * A unit of kind company that has no unit above it is either an ordinary company
 * or the top of a group, and only the server tells which: the companies it says
 * a unit covers name an ordinary company itself, and never the top of a group
 * (`companyCoverage.ts`). So the units without one above are read, the server is
 * asked about them, and the lookup leaves out each one it says is no company.
 *
 * Where the server does not tell, the list is the lookup's own, and the save
 * still refuses the top unit with the reason.
 */

import * as React from 'react';
import { LookupField, type FieldWidgetComponentProps } from '@object-ui/fields';
import { useAdapter } from '@object-ui/react';
import { COMPANY_COVERAGE_MAX_IDS } from '@objectstack/spec/browser-safe';
import { useCompanyCoverage } from '../companies/companyCoverage.js';

const UNIT_OBJECT = 'sys_business_unit';

/** The ids of the units of kind company with no unit above, as the person reads them. `null` while the read is on its way. */
function useTopCompanies(): readonly string[] | null {
  const adapter = useAdapter();
  const [ids, setIds] = React.useState<readonly string[] | null>(null);
  React.useEffect(() => {
    if (!adapter) return;
    let live = true;
    adapter.find(UNIT_OBJECT, {
      $filter: { kind: 'company', parent_business_unit_id: { $null: true } }, $select: ['id'], $top: COMPANY_COVERAGE_MAX_IDS,
    }).then(
      (answer) => live && setIds((answer?.data ?? []).map((row) => String((row as { id: unknown }).id))),
      () => live && setIds([]),
    );
    return () => {
      live = false;
    };
  }, [adapter]);
  return adapter ? ids : [];
}

type Meta = Record<string, unknown> & { lookupFilters?: readonly unknown[] };

export function RecordCompanyChoiceField(props: FieldWidgetComponentProps<unknown>) {
  const tops = useTopCompanies();
  const read = useCompanyCoverage({ unitIds: tops ?? [] });
  const waiting = tops === null || read.state === 'loading';

  // One entry per unit: the full list's filter panel draws no box for these.
  const groups = read.state === 'ready'
    ? (tops ?? []).filter((id) => read.units.get(id)?.companyIds.includes(id) === false)
    : [];
  // A form hands the field's own definition one level down.
  const raw = props.field as unknown as Meta & { field?: Meta };
  const nested = raw.field !== null && typeof raw.field === 'object';
  const meta = nested ? raw.field! : raw;
  const narrowed = {
    ...meta,
    lookupFilters: [...(meta.lookupFilters ?? []), ...groups.map((value) => ({ field: 'id', operator: 'ne', value }))],
  };
  const field = (nested ? { ...raw, field: narrowed } : narrowed) as unknown as typeof props.field;
  return <LookupField {...props} field={field} disabled={props.disabled || waiting} />;
}
