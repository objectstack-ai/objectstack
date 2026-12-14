/**
 * Whether a Setup object's page lets an administrator add or change its rows:
 * the verdict the header badge names as "Editable" or "Read-only".
 *
 * Two doors count. The resolved CRUD affordance (`create` or `edit`, from the
 * object's `managedBy` bucket and `userActions`), and the page's own primary
 * list action: identity objects close the generic New button and offer their
 * create through a declared action instead (Create team, Invite user), so the
 * bucket alone would call them read-only while the page offers the button.
 * A list action with any other variant (a `danger` revoke, a `secondary`
 * export) adds no rows and does not count.
 */
import { resolveEffectiveCrudAffordances, type SchemaLike } from './crudAffordances.js';

interface DeclaredActionLike {
  locations?: unknown;
  variant?: unknown;
}

export interface EditableObjectLike extends SchemaLike {
  actions?: readonly DeclaredActionLike[] | null;
}

/** A list-toolbar action the page draws as its primary button. */
function isPrimaryListAction(action: DeclaredActionLike | null | undefined): boolean {
  if (!action || action.variant !== 'primary') return false;
  return Array.isArray(action.locations) && action.locations.includes('list');
}

export function isManagedObjectEditable(object: EditableObjectLike | null | undefined): boolean {
  if (!object) return false;
  const affordances = resolveEffectiveCrudAffordances(object);
  if (affordances.create || affordances.edit) return true;
  return Array.isArray(object.actions) && object.actions.some(isPrimaryListAction);
}
