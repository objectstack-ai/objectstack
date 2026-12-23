---
'@objectstack/platform-objects': patch
---

feat(platform-objects): a company in the business-unit tree has a profile that documents can print

Clause-②: yes (widening)
Metadata-protocol: none

A business unit of kind Company now has six optional fields: legal name, tax number, registered address, bank, bank account and logo (`legal_name`, `tax_id`, `registered_address`, `bank_name`, `bank_account`, `logo` on `sys_business_unit`). The form and the record page show them for a company and for no other kind of unit.

An app's document reads them through a lookup to the company, so an organization with several companies prints the right seller on each contract or invoice. The showcase example's invoice print page does this, and "Print pages" in the documentation shows how.

With the default permissions, every internal member of the organization can read a profile, the bank account included, only administrators can change it, and external members cannot read it. Existing units are unchanged: the fields are empty until someone fills them.

The help text of a unit's kind now says that a company has this profile. It said that the kind is for grouping and reporting only.

If your app already adds a field with one of these six names to business units, it now redeclares a platform field. What happens depends on the door:

- An app package that is already installed or ships as code is not refused, nor is an object extension saved earlier. Your field is registered at boot, its definition is served in place of the platform's (type, label, when it is shown), and one warning in the log names the field.
- Installing or upgrading an app package is refused when its field differs from the platform's in anything but the label, the help text or the placeholder. A field of the same type that does not carry the platform's `visibleWhen` differs.
- Saving, publishing or restoring an object extension at runtime is refused whatever the field is, because a business unit is a kernel object.

To use the platform's field, remove yours. To keep your own, rename it in the app package. For an extension saved at runtime, keep the data in an object of your own with a lookup to the business unit, then delete the extension.

Before you remove or rename your field, or delete the extension, check who could read it. If a tighter rule protected it, move or clear its values first: they stay in the column, and the platform's field then shows them to everyone who can read the unit.
