// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Ruling 7411414171 (B): a narrowing of the names a customer's `.custom`
// package may give the validation rules its object extension adds to another
// package's object, and of what the registry fold does with a stored one. The
// fold used to merge such a rule BY NAME as it merges two code layers (ADR-0029
// D9.2a), so a rule bearing a package rule's name replaced that rule whole and
// `active: false` switched it off; the save door (the HTTP, MCP and AI doors) and
// `os validate` admitted it. Now a customer rule ends
// in `__c` (`EXTENSION_FIELD_SUFFIX`, the customer suffix of extension fields
// and picklist values) and carries no package rule's name, refused at the
// `object_extension` save, publish and restore doors and at `os validate` /
// `os build`; a stored copy under a package rule's name is left out of the fold
// and reported once, and the package's rule runs (ruling 6545641964's load
// path). Code-layer replacement between two vendor packages is unchanged. No
// key is added or removed, so no tombstone; no D2 conversion: a stored row
// carries no package id the conversion layer can read, so it cannot tell a
// `.custom` row from a vendor's. The rename is the stored pass's instead
// (`renameStoredPairValidationRules`, `@objectstack/metadata-protocol`):
// `os migrate meta --stored --apply` reads each row with its binding, renames
// each such rule `NAME` → `NAME__c` and re-saves the extension through the save
// door.
// It leaves only two cases to the author, each a TODO under this entry: a rule
// already ending in `__c` that a package ships, and a rule whose `NAME__c` a
// package rule or another rule of the same extension already carries.
// No relevance question: the package-rule half turns on what the installed
// packages ship, and the rows it governs are a deployment's stored ones.
export const entry: SemanticMigration = {
  id: 'pair-validation-rule-suffix',
  surface:
    'A validation rule a `.custom` package\'s object extension adds to another package\'s object (Studio\'s '
    + 'Validations tab on an installed object, `PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom`, the '
    + 'MCP and AI draft doors, or `objectExtensions[].validations` of a `.custom` package\'s source) whose `name` does '
    + 'not end in `__c`, e.g. `credit_check`, or is the name of a rule a package ships for that object, e.g. '
    + '`{ extend: \'crm_account\', validations: [{ name: \'credit_cap\', active: false, … }] }` where the package '
    + 'ships `credit_cap`.',
  replacement:
    'FROM a rule named `NAME` TO the same rule named `NAME__c` (`credit_check` → `credit_check__c`); a rule already '
    + 'ending in `__c` that a package also ships takes another name of its own ending in `__c`. A rule that only '
    + 'switched off or reworded a package rule is deleted: a customer rule never replaces or switches off a package '
    + 'rule. `os migrate meta --stored --apply` renames each such stored rule `NAME` → `NAME__c` (without `--apply` it '
    + 'reports what it would rename); it leaves to the author, as a TODO, only a rule already ending in `__c` that a '
    + 'package ships and a rule whose `NAME__c` a package rule or another rule of the same extension already carries.',
  reason:
    'The registry merged a `.custom` extension\'s rules by name, the way two vendor packages merge, so a customer '
    + 'rule bearing a package rule\'s name replaced it, condition included, and `active: false` turned it off; and a '
    + 'package version that later shipped a rule under a name a customer had used was replaced the same way. Now the '
    + 'save, publish and restore doors answer `400 VALIDATION_ERROR` at `validations[N].name`, `os validate` and '
    + '`os build` exit 1 with the same sentence, and a stored rule under a package rule\'s name is not run: the '
    + 'package\'s rule is, and the boot log names the stored copy once '
    + '(`[pair_validation_rule_name_held]`). A stored unsuffixed rule of a name no package ships still runs, and its '
    + 'extension\'s next save is refused until it is renamed. The stored pass makes that rename, not the conversion '
    + 'layer: a stored row carries no package id the conversion layer reads, and the stored pass reads each row with '
    + 'its binding. Other references to the rule name (a translation key, a report) are not rewritten and move by '
    + 'hand.',
  acceptanceCriteria:
    'Every validation rule in each `.custom` package\'s object extensions ends in `__c` and is not the name of a '
    + 'rule the extended object\'s packages ship: `os validate` exits 0, saving each such extension through '
    + '`PUT /api/v1/meta/object_extension/OBJECT?package=BASE.custom` answers 200, and the boot log carries no '
    + '`[pair_validation_rule_name_held]` line.',
};
