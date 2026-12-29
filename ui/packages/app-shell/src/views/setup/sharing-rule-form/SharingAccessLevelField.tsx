// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field:sharing-access-level` — a sharing rule's access level, and under it, for a
 * rule that shares with the business unit its records name, what the rule will do
 * once it is saved (ADR-0172 D6, lines 3 and 4): who gets what, that an empty field
 * shares with nobody, and that whoever may edit the field decides who sees the
 * record. The panel is written from the form's own choices and appears once the last
 * of them is made.
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { SelectField, type FieldWidgetComponentProps } from '@object-ui/fields';
import { usePermissions } from '@object-ui/permissions';
import { SetupAccessInlineFrame, useSetupAccessWords } from '../positions/setupAccessWords.js';
import { SETUP_PERMISSION_SETS_TYPE, accessDirectoryPath, holdsAccessDirectoryCapability } from '../accessDirectory.js';
import { choiceOfRow, isRecordUnitChoice, type RecordUnitChoice } from './recipientChoice.js';
import { useShareableUnits } from './shareableObjects.js';
import { useFieldLabels } from './useFieldLabels.js';

type Access = 'read' | 'edit';

/** Who gets what, by the choice and the access level. */
const WHO = {
  record_unit: { read: 'effect.unitRead', edit: 'effect.unitEdit' },
  record_unit_and_below: { read: 'effect.belowRead', edit: 'effect.belowEdit' },
} as const satisfies Record<RecordUnitChoice, Record<Access, string>>;

export function SharingAccessLevelField(
  props: FieldWidgetComponentProps<string> & { onAutofill?: unknown },
): React.ReactElement {
  const { onAutofill: _onAutofill, dependentValues, ...select } = props;
  const choice = choiceOfRow(dependentValues);
  const field = dependentValues?.recipient_id;
  const object = dependentValues?.object_name;
  return (
    <>
      {/* The field takes the whole row for the panel's sake; the list keeps a cell's width. */}
      <div className="sm:max-w-sm">
        <SelectField {...select} />
      </div>
      {!props.readonly && isRecordUnitChoice(choice) && typeof field === 'string' && field !== '' && typeof object === 'string' && (
        <SetupAccessInlineFrame fallback={null}>
          <Effect choice={choice} access={props.value === 'edit' ? 'edit' : 'read'} objectName={object} field={field} dataSource={props.dataSource} />
        </SetupAccessInlineFrame>
      )}
    </>
  );
}

function Effect({ choice, access, objectName, field, dataSource }: {
  choice: RecordUnitChoice;
  access: Access;
  objectName: string;
  field: string;
  dataSource: unknown;
}): React.ReactElement | null {
  const { say } = useSetupAccessWords('sharingRule');
  const units = useShareableUnits();
  const labels = useFieldLabels(objectName, dataSource);
  const { systemPermissions } = usePermissions();
  const titleId = React.useId();
  const object = units !== 'loading' ? units?.objects.get(objectName) : undefined;
  // Nothing is promised for a field the server would refuse, or before it has answered.
  if (!object?.unitFields.includes(field) || !labels) return null;
  const words = { field: labels.get(field) ?? field, object: object.label };
  return (
    <section aria-labelledby={titleId} className="space-y-2 rounded-md border bg-muted/40 px-3 py-3 text-sm" data-testid="sharing-rule-effect">
      <h4 id={titleId} className="font-medium">{say('effect.title')}</h4>
      <ul className="list-disc space-y-1.5 ps-5">
        <li>{say(WHO[choice][access], words)}</li>
        <li>{say('effect.empty', words)}</li>
        <li>
          {say('effect.decides', words)}
          {holdsAccessDirectoryCapability(systemPermissions) && (
            <>
              {' '}
              <Link className="font-medium text-primary underline-offset-4 hover:underline" to={accessDirectoryPath(SETUP_PERMISSION_SETS_TYPE)} target="_blank" rel="noreferrer">
                {say('effect.editRights')}
              </Link>
            </>
          )}
        </li>
      </ul>
    </section>
  );
}
