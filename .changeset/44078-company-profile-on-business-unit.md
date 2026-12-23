---
'@objectstack/platform-objects': patch
---

feat(platform-objects): a company in the business-unit tree has a profile that documents can print

Clause-②: yes (widening)
Metadata-protocol: none

A business unit of kind Company now has six optional fields: legal name, tax number, registered address, bank, bank account and logo (`legal_name`, `tax_id`, `registered_address`, `bank_name`, `bank_account`, `logo` on `sys_business_unit`). The form and the record page show them for a company and for no other kind of unit.

An app's document reads them through a lookup to the company, so an organization with several companies prints the right seller on each contract or invoice. The showcase example's invoice print page does this, and "Print pages" in the documentation shows how.

Every internal member of the organization can read a profile, the bank account included. Only administrators can change it, and external members cannot read it. Existing units are unchanged: the fields are empty until someone fills them.

If your app already adds a field with one of these six names to business units, it now redeclares a platform field. Saving, publishing or installing that extension is refused when its definition differs in anything but display properties, such as the field type. Remove your field to use the platform's, or rename it to keep your own.
