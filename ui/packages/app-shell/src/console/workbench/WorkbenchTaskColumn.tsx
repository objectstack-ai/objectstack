// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's 「My tasks」 column: the first of the today section's
 * three columns, beside 「Awaiting approval」 and 「Notifications」, in the same
 * card (`WorkColumn`).
 *
 * Today the column reads nothing: its body is one line that opens the open
 * tasks assigned to the person (`sys_task`'s `assigned_to_me` list view, in
 * the app the home is open in), and so is its 「View all」. It claims no count
 * and no "nothing assigned", because it has asked no source. The task list
 * (rows, count, quick-add) replaces this module's body; the page mounts the
 * column and owns nothing inside it.
 *
 * @module
 */

import { useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { WorkColumn } from '../home/HomeRail.js';

/** The tasks list the column opens: open tasks assigned to the person. */
export function workbenchTasksPath(appSegment: string): string {
  return `/apps/${encodeURIComponent(appSegment)}/sys_task/view/assigned_to_me`;
}

export function WorkbenchTaskColumn({ appSegment }: { appSegment: string }) {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const openTasks = () => navigate(workbenchTasksPath(appSegment));
  return (
    <div data-workbench-slot="tasks" className="min-w-0">
      <WorkColumn
        title={t('workbench.tasks.title', { defaultValue: 'My tasks' })}
        count={0}
        onViewAll={openTasks}
        t={t}
        testId="workbench-tasks"
      >
        <button
          type="button"
          onClick={openTasks}
          data-testid="workbench-tasks-open"
          className="flex h-10 w-full items-center gap-2 border-t px-3 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none max-sm:min-h-11"
        >
          <span className="min-w-0 flex-1 truncate">
            {t('workbench.tasks.open', { defaultValue: 'Open the tasks assigned to you' })}
          </span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </button>
      </WorkColumn>
    </div>
  );
}
