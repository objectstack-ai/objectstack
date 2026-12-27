// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The people directory's department filter: a button naming the department in
 * force, over the tree of the open departments. Picking one lists its people
 * and those of every department under it; each line says how many that is.
 *
 * The counts are asked for when the tree first opens, not with the page.
 *
 * @module
 */

import { useState } from 'react';
import { Building2, ChevronDown } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { unitTree, type UnitNode } from './peopleDirectory.js';
import { useUnitCounts, type Directory } from './useWorkbenchPeople.js';

const LINE_CLASSES =
  'flex h-8 w-full items-center gap-3 rounded-md px-2 text-start text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none max-sm:h-11';

export function WorkbenchUnitFilter({
  directory,
  unitId,
  onPick,
}: {
  directory: Directory;
  unitId?: string;
  onPick: (unitId: string | undefined) => void;
}) {
  const { t } = useObjectTranslation();
  const [open, setOpen] = useState(false);
  const counts = useUnitCounts(directory, open);
  const all = t('workbench.people.allUnits', { defaultValue: 'All departments' });
  const picked = directory.units.find((unit) => unit.id === unitId);
  const pick = (id: string | undefined) => {
    onPick(id);
    setOpen(false);
  };

  const branch = ({ unit, children }: UnitNode) => (
    <li key={unit.id}>
      <button
        type="button"
        onClick={() => pick(unit.id)}
        aria-current={unit.id === unitId || undefined}
        data-testid="workbench-people-unit"
        className={cn(LINE_CLASSES, unit.id === unitId && 'bg-accent font-medium')}
      >
        <span className="min-w-0 flex-1 truncate">{unit.name}</span>
        {counts.has(unit.id) && (
          <span className="text-xs font-normal tabular-nums text-muted-foreground">{counts.get(unit.id)}</span>
        )}
      </button>
      {children.length > 0 && <ul className="ps-4">{children.map(branch)}</ul>}
    </li>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 max-w-64 font-normal max-sm:h-11"
          aria-label={`${t('workbench.people.filterByUnit', { defaultValue: 'Filter by department' })}: ${picked?.name ?? all}`}
          data-testid="workbench-people-unit-filter"
        >
          <Building2 className="size-4 text-muted-foreground" aria-hidden />
          <span className="truncate">{picked?.name ?? all}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[min(28rem,70vh)] w-72 overflow-y-auto p-1.5">
        <button
          type="button"
          onClick={() => pick(undefined)}
          aria-current={!picked || undefined}
          className={cn(LINE_CLASSES, !picked && 'bg-accent font-medium')}
        >
          {all}
        </button>
        <ul>{unitTree(directory.units).map(branch)}</ul>
      </PopoverContent>
    </Popover>
  );
}
