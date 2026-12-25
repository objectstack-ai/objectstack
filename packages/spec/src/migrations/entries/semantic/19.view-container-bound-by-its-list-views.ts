// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A container that names its object only inside its `listViews` used to pass
// validation and lose every view at boot. It binds to that object now, so the
// checks that judge a bound container judge it: the one-container-per-object
// refusal, the menu entry's `viewName`, the object name itself. No D2
// conversion: which container to keep, which view a menu meant and which object
// a misspelt name meant are the author's answers.
export const entry: SemanticMigration = {
  id: 'view-container-bound-by-its-list-views',
  surface:
    'A views[] container with no object, no list.data.object, no form.data.object and no name, whose every listViews '
    + "entry reads one and the same object (data: { provider: 'object', object: 'task' }). It now belongs to that "
    + 'object, as if it wrote object: \'task\'. Refused because of it: a second container of the same object in one '
    + 'package (its own, or another of this shape); a menu entry on that object whose viewName names none of its list '
    + 'views; and a container whose listViews name an object that neither the stack nor the platform defines, such as '
    + 'one without its namespace prefix. The other checks that read a container\'s object judge it too: the fields of '
    + 'a list with no data are checked against the object, and an action of type form whose target names one of these '
    + 'lists is an error where it was a warning. Not the shape: a container whose listViews read different objects, or '
    + 'where one names none. It still binds to nothing, and is a warning, view-container-unbound.',
  replacement:
    'Keep one container per object: move the listViews entries into the container that already belongs to the object. '
    + 'FROM views: [{ object: \'task\', list }, { listViews: { mine } }] TO views: [{ object: \'task\', list, '
    + 'listViews: { mine } }]. Correct a viewName to one of the object\'s list views, or remove it to open the default '
    + 'list. Write the object\'s full name, with its namespace prefix, in each listViews entry. In a stack with '
    + 'packages[] the reported name may be right, because each package body is also checked by itself; then do not '
    + 'change the name: for a viewName on a list that a sibling package gives the object, add requiresObject: '
    + '\'OBJECT\' to the menu entry or move the entry into an app of the package that declares the list, and for an '
    + 'object that only the top level declares, move it into an entry of packages[] or move the container to the '
    + 'top-level views.',
  reason:
    'The boot could not name an object for such a container, so it dropped every view in it with a line in the server '
    + 'log, and a menu entry that opened one showed the whole unfiltered object, while validation passed. Its views '
    + 'are now served as OBJECT.KEY. An artifact built before this keeps loading, and its containers bind the same '
    + 'way: a second container of an object used to be dropped there, and it now takes the object\'s name from the '
    + 'first one, replaces a list of the same key, and can add a second default list, and the server log says so once '
    + 'for that object. Merge the two and build the package again.',
  acceptanceCriteria:
    'os validate and os build report no "View container \'NAME\' is declared twice" finding, no '
    + 'view-ref-nav-view-missing and no object-reference-unknown at a views[] path, and no view-container-unbound '
    + 'warning; each listViews entry of the container is offered in its object\'s view switcher; and a menu entry '
    + 'whose viewName was right still carries it and opens that list.',
  relevantWhen: { kind: 'stack-declares', keys: ['views'] },
};
