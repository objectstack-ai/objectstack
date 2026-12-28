// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { cel, P } from '@objectstack/spec';

/**
 * Product — a small price-book / catalog. The invoice line's `product` lookup
 * points here; selecting a product auto-fills the line's `description` and,
 * when the currencies match, its `unit_price` (the line-item grid copies
 * matching field names from the chosen record — the catalog typeahead every
 * invoicing tool has: QuickBooks "Product/Service", Stripe price catalog,
 * NetSuite item column). The catalog price is in the home currency; on an
 * invoice in another currency the line's price stays empty and the grid says
 * why, since nothing converts it.
 */
export const Product = ObjectSchema.create({
  name: 'showcase_product',
  // [ADR-0090 D1] grandfather stamp: public demo catalog data.
  sharingModel: 'public_read_write',
  label: 'Product',
  pluralLabel: 'Products',
  icon: 'package',
  color: 'green',
  description: 'A sellable product with a catalog price.',

  fields: {
    name: Field.text({ label: 'Name', required: true, searchable: true, maxLength: 120, group: 'product' }),
    sku: Field.text({ label: 'SKU', searchable: true, maxLength: 40, group: 'product' }),
    description: Field.text({ label: 'Description', maxLength: 200, group: 'product' }),
    category: Field.lookup('showcase_category', { label: 'Category', group: 'product' }),
    unit_price: Field.currency({ label: 'Unit Price', min: 0, group: 'pricing' }),
    active: Field.boolean({ label: 'Active', defaultValue: true, group: 'product' }),
  },

  // ADR-0085 §5: the form, detail and drawer layout is derived from these
  // groups, so each field is placed in a named section rather than left to the
  // untitled fallback, which the field-no-consumers rule credits to no one (#32168).
  fieldGroups: [
    { key: 'product', label: 'Product' },
    { key: 'pricing', label: 'Pricing' },
  ],
});

/**
 * Invoice + Invoice Line — the canonical master-detail "header + line items"
 * shape. Unlike project↔task (a task is added to a project over time), an
 * invoice is meaningless without its lines: you enter the header AND its lines
 * together, in one atomic transaction. So the invoice's `lines` field group
 * names `showcase_invoice_line` — every standard New/Edit Invoice form renders
 * an editable line-item grid (the `lines` group picks the grid form
 * factor with `inlineEdit: 'grid'`), and the invoice `total` rolls the line
 * amounts up server-side. This is where inline master-detail entry belongs.
 */
export const Invoice = ObjectSchema.create({
  name: 'showcase_invoice',
  // [ADR-0090 D1] grandfather stamp: isolation is RLS-owned (owner == current_user.email); lines derive via controlled_by_parent.
  sharingModel: 'public_read_write',
  label: 'Invoice',
  pluralLabel: 'Invoices',
  icon: 'receipt',
  color: 'green',
  description: 'A customer invoice entered together with its line items.',

  // Files on an invoice: users attach files to the record. A print stores
  // none: `@objectstack/service-print` answers the PDF as a download.
  enable: { files: true },

  // A PAID invoice is closed (ADR-0162). The platform refuses a caller's
  // update or delete of a paid invoice, and any write that adds, changes,
  // moves or removes one of its lines (`showcase_invoice_line`, its
  // `master_detail` child), with `409 RECORD_LOCKED`, at every door, whatever
  // grants the caller holds. Nothing is stored for it: the record is closed
  // because its stored `status` is `paid`. A system context is not bound — the
  // seed loads the paid invoices and their lines as system, and the app's own
  // `runAs: 'system'` automation is how a closed invoice would be reopened.
  // The approval sign-off (`showcase_invoice_signoff`) mirrors no status onto
  // this object, so the approvals checks on a closing field concern none of it.
  closedStates: {
    status: ['paid'],
  },

  // Per-record row-action gating (objectui#2614) — the built-in row buttons
  // follow the same truth as `closedStates` above instead of advertising an
  // edit the server will refuse. The two flags demonstrate the
  // two semantics: Edit stays visible but DISABLED on paid rows (the user sees
  // the affordance exists and is off), while Delete is HIDDEN outright (a paid
  // invoice is an accounting record; offering delete would be noise). Draft
  // and sent invoices keep the full untouched menu — the predicates evaluate
  // per row against `record.*` on the same CEL engine as everything else.
  userActions: {
    edit: { disabledWhen: P`record.status == 'paid'` },
    delete: { visibleWhen: P`record.status != 'paid'` },
  },

  // [#35889] The lines are part of the invoice: this group puts the
  // `showcase_invoice_line` table in the invoice's record page after its
  // fields, inlines it in the New / Edit Invoice form, and lets Edit on the
  // record page save the invoice and its lines together. A master-detail
  // child no group names is only a tab of the record page.
  fieldGroups: [
    { key: 'invoice', label: 'Invoice' },
    // The seller's profile, read through `seller_company` (#44078).
    { key: 'seller', label: 'Seller' },
    {
      key: 'lines',
      // The grid's heading on the New / Edit Invoice form (#41414). On the
      // record page the same table is headed as every related list is: by the
      // `label` of this object's `relatedLists` entry for the line, and with
      // none declared by the line's plural label ("Invoice Lines").
      label: 'Line Items',
      relatedList: 'showcase_invoice_line',
      // Thin, high-volume line items → the editable grid form factor. The
      // grid's layout is this placement's (#41414): its form factor, totals
      // column and entry columns sit here, on the group that places it.
      inlineEdit: 'grid',
      // The grid's totals line and the tax stack under it sum this column. A
      // total is drawn only where it is declared, never derived from the
      // columns (ruling 7720512413).
      amountField: 'amount',
      /**
       * The entry grid's columns, declared EXPLICITLY rather than auto-derived
       * — and the declaration is load-bearing, not decoration.
       *
       * Auto-derivation curates: past `DEFAULT_MAX_INLINE_COLUMNS` (6) it keeps
       * the primary + every required column, fills the rest by type usefulness,
       * and marks the overflow `defaultHidden` (the column chooser reveals it).
       * This line had exactly 6 editable fields, so nothing was curated. Adding
       * `service_start` below makes 7, and the one that loses the tie-break is
       * `receipt` — a `file` column, which the fill-priority table does not
       * rank, so it sorts last. That column is objectui#2360's upload-in-grid
       * fixture: demoting it out of the default view is precisely the cost that
       * kept `time` out of objectui#3569, and it is not a cost worth paying.
       *
       * Declaring the set opts out of curation entirely (`deriveDetail` routes
       * an author-supplied set through `hydrateColumns`, which never sets
       * `defaultHidden`), so all seven stay default-visible and `receipt`'s
       * visibility stops depending on a tie-break it happens to be losing.
       *
       * Identity-only `{ name }` entries on purpose: `hydrateColumns` fills
       * label, type, options, lookup target, `readonlyWhen`/`requiredWhen` and
       * the computed `expression` from the schema, so labels stay translatable
       * and the columns cannot drift from the invoice line's field definitions.
       * (`name` is the grid's column identity since objectui#3951 — the
       * retired `field` spelling this block originally used is now refused at
       * parse, #9227.) `position` is absent because it is the grid's
       * drag-reorder sort field, never a cell.
       */
      formColumns: [
        { name: 'product' },
        { name: 'description' },
        { name: 'service_start' },
        { name: 'quantity' },
        { name: 'unit_price' },
        { name: 'receipt' },
        { name: 'amount' },
      ],
    },
  ],

  fields: {
    name: Field.text({ label: 'Invoice Number', required: true, searchable: true, maxLength: 60, group: 'invoice' }),
    // Forward record-picker config (spec lookup* props). The renderer
    // auto-derives columns from the Account schema, but here we curate them and
    // — crucially — SCOPE the picker so a rep can't invoice a churned account.
    // `lookupFilters` is the structured, picker-honoured form of referenceFilters.
    account: Field.lookup('showcase_account', {
      group: 'invoice',
      label: 'Account',
      required: true,
      descriptionField: 'industry',
      // Read side: an "Invoices" list on the Account detail page, derived from
      // this lookup with NO hand-built page; the Account's field group
      // `invoices` places it as a table in the details, and the Account's
      // `relatedLists` entry names its columns (the parent's layout,
      // objectstack#41415); it declares no `label`, so the list is titled by
      // this object's plural label.
      lookupColumns: [
        'name',
        { field: 'industry', label: 'Industry', type: 'select' },
        { field: 'status', label: 'Lifecycle', type: 'select' },
        { field: 'annual_revenue', label: 'Annual Revenue', type: 'currency' },
      ],
      lookupFilters: [{ field: 'status', operator: 'ne', value: 'churned' }],
    }),
    // Dependent (cascading) lookup — the billing contact must belong to the
    // selected account. `dependsOn: ['account']` scopes this picker by the
    // invoice's own `account` value: string form = same key on both sides
    // (invoice.account ↔ showcase_contact.account). Until an account is
    // chosen the picker has nothing to scope by; after switching accounts the
    // candidate list changes with it.
    //
    // `restrict`: an invoice keeps the contact it was billed to, so a contact
    // an invoice names cannot be deleted, and the refusal names the invoice
    // object and this field. The default, `set_null`, would not clear it
    // either: `no_invoice_for_churned_account` below reads through `account`,
    // which a rule cannot do while a delete clears references, so the delete
    // would be refused, and the person deleting would not be told the field.
    contact: Field.lookup('showcase_contact', {
      group: 'invoice',
      label: 'Contact',
      deleteBehavior: 'restrict',
      descriptionField: 'email',
      dependsOn: ['account'],
    }),
    // Owner email — the row-level-security anchor. The `showcase_contributor`
    // permission set scopes invoice SELECT to `owner = current_user.email` (email
    // is the unique, seedable identifier), so a contributor sees only their own
    // invoices; because `showcase_invoice_line` is `controlled_by_parent`, the
    // lines follow automatically (ADR-0055). Mirror of `project.owner`, and
    // labelled apart from the platform-injected `owner_id` lookup ("Owner").
    owner: Field.text({ label: 'Owner Email', maxLength: 200, group: 'invoice' }),
    // [#44078] The company that issues this invoice: a business unit of kind
    // `company` (Setup → Business Units). The five formula fields below read its
    // profile through this lookup, one hop, for the invoice's print page
    // (`ui/pages/invoice-document.page.ts`), so the page prints the seller the
    // invoice names and not a name written into the page.
    //
    // Read live, as the person opening the invoice: a company renamed today
    // reads its new name on an old invoice. An app whose signed documents must
    // not change stores the values on the document instead.
    //
    // `restrict`, as on `contact`: a company that issued an invoice stays.
    seller_company: Field.lookup('sys_business_unit', {
      group: 'invoice',
      label: 'Seller Company',
      deleteBehavior: 'restrict',
      lookupFilters: [{ field: 'kind', operator: 'eq', value: 'company' }],
    }),
    // Empty when the invoice names no seller, and when the company left the
    // value blank. The name falls back to the unit's own name, so a document
    // never prints without a seller once one is chosen.
    seller_legal_name: Field.formula({
      group: 'seller',
      label: 'Seller',
      returnType: 'text',
      expression: cel`isBlank(record.seller_company.?legal_name.orValue(null)) ? record.seller_company.?name.orValue(null) : record.seller_company.?legal_name.orValue(null)`,
    }),
    seller_tax_id: Field.formula({
      group: 'seller',
      label: 'Tax Number',
      returnType: 'text',
      expression: cel`record.seller_company.?tax_id.orValue(null)`,
    }),
    seller_address: Field.formula({
      group: 'seller',
      label: 'Registered Address',
      returnType: 'text',
      expression: cel`record.seller_company.?registered_address.orValue(null)`,
    }),
    seller_bank_name: Field.formula({
      group: 'seller',
      label: 'Bank',
      returnType: 'text',
      expression: cel`record.seller_company.?bank_name.orValue(null)`,
    }),
    seller_bank_account: Field.formula({
      group: 'seller',
      label: 'Bank Account',
      returnType: 'text',
      expression: cel`record.seller_company.?bank_account.orValue(null)`,
    }),
    // Region the sale was booked in — the invoice-side target of the Revenue
    // Pulse dashboard's shared "region" filter (framework#2501): accounts map
    // the same filter to their own `sales_region` via `filterBindings`.
    region: Field.select({
      group: 'invoice',
      label: 'Region',
      options: [
        { label: 'AMER', value: 'amer', default: true },
        { label: 'EMEA', value: 'emea' },
        { label: 'APAC', value: 'apac' },
      ],
    }),
    status: Field.select({
      group: 'invoice',
      label: 'Status',
      required: true,
      options: [
        { label: 'Draft', value: 'draft', default: true, color: '#94A3B8' },
        { label: 'Sent', value: 'sent', color: '#3B82F6' },
        { label: 'Paid', value: 'paid', color: '#10B981' },
        { label: 'Void', value: 'void', color: '#EF4444' },
      ],
    }),
    // Conditional rule (B2): an invoice must carry an issue date once it leaves
    // Draft. Authored as a CEL `requiredWhen`; the client makes the field show a
    // required marker + blocks submit, and the server's rule-validator enforces
    // the same predicate over the merged record — one rule, both ends agree.
    issued_on: Field.date({
      group: 'invoice',
      label: 'Issued On',
      requiredWhen: P`record.status in ['sent', 'paid']`,
    }),
    // Conditional rule (B2): once an invoice is Paid, its tax rate is locked.
    // `readonlyWhen` makes the client render the field read-only. On the
    // server the whole paid invoice is closed (`closedStates` above), so a
    // caller's write to it is refused rather than stripped field by field.
    // Header tax rate (percent). The line-item entry form reads it live to show
    // a Subtotal / Tax / Total stack under the grid as lines are entered.
    tax_rate: Field.number({
      group: 'invoice',
      label: 'Tax Rate (%)',
      min: 0,
      max: 100,
      defaultValue: 0,
      readonlyWhen: P`record.status == 'paid'`,
    }),
    // Conditional rule (B2): "Paid On" is only meaningful — and only shown —
    // once the invoice is Paid, and then it is required. `visibleWhen` is a
    // pure client UX concern (the server has no visibility notion); the
    // `requiredWhen` half is enforced on both ends.
    paid_on: Field.date({
      group: 'invoice',
      label: 'Paid On',
      visibleWhen: P`record.status == 'paid'`,
      requiredWhen: P`record.status == 'paid'`,
    }),
    // Roll-up: recomputed server-side as line items are inserted/updated/deleted
    // (child FK auto-detected: showcase_invoice_line.invoice). This is the line
    // subtotal; the tax-inclusive grand total is shown live during entry.
    total: Field.summary({
      group: 'invoice',
      label: 'Subtotal',
      summaryOperations: { object: 'showcase_invoice_line', field: 'amount', function: 'sum' },
      currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' },
    }),

    // ── Multi-currency (ADR-0144) ─────────────────────────────────────────
    //
    // An invoice is billed in the customer's currency, and the company reports
    // in its own: the organization's home currency (Setup → Localization →
    // Default currency). Five fields make that work, and every one of them is
    // declared here and referenced by name. The platform injects none of them
    // and fixes none of their names.
    //
    //   currency_code   the currency this invoice is billed in (ISO 4217).
    //   invoice_date    the document date; the exchange rate in force on this
    //                   day converts the invoice.
    //   amount          the tax-inclusive total, in `currency_code`
    //                   (`currencyMode: 'record'`).
    //   amount_home     the same total converted into the home currency. The
    //                   engine writes it at every write that moves the amount,
    //                   its currency or its date, and stores the rate it used in
    //   amount_rate     (1 home unit = rate units of `currency_code`).
    //
    // Rates come from Setup → Currency & Units → Exchange Rates
    // (`sys_exchange_rate`). A foreign invoice dated before any rate of its
    // currency is REFUSED, naming the currency and the date; nothing converts
    // at 1:1 or at the nearest rate.
    // Consolidated reporting sums `amount_home`, never `amount`: the Revenue
    // Pulse dataset does.
    //
    // The line items follow the invoice's currency (ADR-0144 D2, amended): a
    // line's `unit_price` and `amount` name `invoice.currency_code`, so a EUR
    // invoice's lines are euros and draw `€` in the grid, the totals stack and
    // the document's line table (objectstack#36005). The `total` Subtotal is
    // their roll-up through that same `master_detail`, so it is in the
    // invoice's currency too (D6, amended). Once an invoice has a line, its
    // `currency_code` locks: a change is refused until no line follows it (the
    // lock under D2). A line with an amount needs its invoice to have a code.

    // The record currency. A `text` field declaring the ISO 4217 value domain,
    // so a write can store only a real code. Optional: an invoice without a
    // currency has no `amount` yet (see below).
    currency_code: Field.text({
      group: 'invoice',
      label: 'Currency',
      maxLength: 3,
      valueDomain: 'iso_4217_currency',
    }),
    // The document date, distinct from `issued_on` (blank on a draft): a
    // foreign amount needs a date to pick its rate, so a draft dated today is
    // convertible from its first save.
    invoice_date: Field.date({
      group: 'invoice',
      label: 'Invoice Date',
      required: true,
      defaultValue: 'NOW()',
    }),
    // The tax-inclusive total in the invoice's own currency, recomputed on every
    // write from the Subtotal roll-up (the roll-up's recompute is itself a
    // write, so adding a line moves it). It stays blank until a currency is
    // chosen: an amount of money with no currency is not an amount the engine
    // will store or convert. Rounded to two decimals, so the stored total is
    // the one the invoice states (the seeded yen lines are whole yen, so a yen
    // total stays whole).
    amount: Field.currency({
      group: 'invoice',
      label: 'Total incl. Tax',
      expression: cel`record.currency_code == null || record.currency_code == '' ? null : double(round((record.total == null ? 0 : record.total) * (1 + (record.tax_rate == null ? 0 : record.tax_rate) / 100) * 100)) / 100`,
      currencyConfig: {
        currencyMode: 'record',
        currencyField: 'currency_code',
        homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' },
      },
    }),
    // Written by the engine only (`readonly`), in `dynamic` mode: it displays
    // in the home currency, so this metadata never names that currency.
    amount_home: Field.currency({
      group: 'invoice',
      label: 'Total incl. Tax (Home Currency)',
      readonly: true,
    }),
    // The rate the conversion used, kept with every digit it was stored with
    // (no `scale`, so nothing rounds the rate a reader is shown).
    amount_rate: Field.number({
      group: 'invoice',
      label: 'Exchange Rate',
      readonly: true,
    }),
  },

  validations: [
    {
      // RELATIONSHIP TRAVERSAL — the rule reads a field of the record this one
      // POINTS AT, one hop through the `account` lookup.
      //
      // The picker above already scopes churned accounts out of the dropdown
      // with `lookupFilters`, and that is exactly why this rule earns its place:
      // a picker filter is a UI affordance, not a server guarantee. A write that
      // never touches the picker — the REST API, an import, a flow, an AI agent
      // — reaches the same column with no such scoping. Declared in the UI and
      // unenforced on the server is the shape the platform refuses to ship.
      //
      // The predicate states the FAILURE condition. The engine reads the
      // account under SYSTEM authority before evaluating — a validation rule's
      // output is a pass/fail the system enforces, not data handed to the user
      // — and reads ONLY the columns the predicate names. So a rep who cannot
      // read accounts at all is still held to this rule, and can still file
      // invoices against the accounts it allows. Reading as the rep instead
      // would make the rule unauthorable for exactly the person it constrains.
      type: 'script' as const,
      name: 'no_invoice_for_churned_account',
      label: 'No Invoice For Churned Account',
      description: 'An invoice cannot be issued against an account that has churned.',
      condition: P`record.account.status == 'churned'`,
      message: 'This account has churned — reactivate it before invoicing.',
    },
  ],
});

/**
 * A line's money is in its invoice's currency (ADR-0144 D2, amended): the
 * two-segment `currencyField` reads the code off the `invoice` master. The
 * line stores no code of its own (objectstack#36005).
 */
const LINE_CURRENCY = { currencyMode: 'record', currencyField: 'invoice.currency_code' } as const;

/** Invoice line item — owned by its invoice, entered inline in the grid. */
export const InvoiceLine = ObjectSchema.create({
  name: 'showcase_invoice_line',
  label: 'Invoice Line',
  pluralLabel: 'Invoice Lines',
  icon: 'list',
  color: 'green',
  description: 'A single billable line on an invoice.',

  // ADR-0055: a line's access is CONTROLLED BY ITS PARENT invoice — a user sees
  // and edits a line only if they can see/edit its `invoice` master. No RLS is
  // authored here; the security layer derives it from the required master_detail
  // relationship (`invoice`). This is the canonical master-detail use of
  // controlled_by_parent (a line is meaningless apart from its invoice).
  sharingModel: 'controlled_by_parent',

  fields: {
    invoice: Field.masterDetail('showcase_invoice', {
      label: 'Invoice',
      required: true,
      deleteBehavior: 'cascade',
    }),
    // Catalog lookup. Picking a product auto-fills `description`, and
    // `unit_price` when the currencies match (the grid copies same-named
    // fields from the selected product record; a home-currency price is not
    // copied onto a line in another currency).
    // Line sort position — stamped by the grid on drag-reorder so the order
    // persists. Excluded from the editable columns (it's not hand-entered).
    position: Field.number({ label: 'Position', defaultValue: 0 }),
    // Conditional rule (B2 in grids, PARENT-scoped): once the header invoice is
    // Paid, its lines are frozen. `readonlyWhen` here references the header as
    // `parent`, so the inline grid evaluates it per row against the live invoice
    // record and locks the cell — the "paid invoice → lock lines" case (#1581).
    // That is the client's half. The server's is the invoice's `closedStates`:
    // a line is a `master_detail` child of the invoice, so adding, editing,
    // moving or removing a line under a paid invoice is refused whole with
    // `RECORD_LOCKED`, which no field-level rule could do.
    product: Field.lookup('showcase_product', {
      label: 'Product',
      required: true,
      readonlyWhen: P`parent.status == 'paid'`,
    }),
    // Conditional rule (B2 in grids): a bulk line (large quantity) must carry a
    // description note. `requiredWhen` here is ROW-scoped — it references the
    // line's own `record`, so the inline grid flags this cell required per row
    // as the quantity crosses the threshold. (A header-driven lock referencing
    // `parent` — see `product`/`quantity`/`unit_price` — is the parent-scoped
    // counterpart; both are evaluated by the inline grid. See ADR-0036 / #1581.)
    description: Field.text({
      label: 'Description',
      maxLength: 200,
      requiredWhen: P`record.quantity >= 100`,
    }),
    /**
     * Clock time the billed work started — the inline grid's `time` fixture
     * (objectui#3569). ⛔ Do not "tidy" this field away: it is the ONLY place in
     * showcase where a `time` field sits inside an inline-edit grid, and the
     * grid's time control has no other real-machine coverage. `field_zoo.f_time`
     * seeds a `time` value but is not a master-detail child, so it never reaches
     * this rendering path.
     *
     * objectui#3569 split `date` / `datetime` / `time` into three grid controls;
     * a renderer that folds `time` back onto the `date` control feeds `HH:mm`
     * into an `<input type="date">`, which shows nothing and writes the clock
     * out of the record on the next save. Only a running grid can catch that.
     *
     * Honest on a T&M line, and deliberately scoped: a services line bills hours
     * (`quantity`) at a rate (`unit_price`), so a start clock plus that duration
     * describes the whole billed window — no second `service_end` field that
     * would only restate it. Goods lines leave it empty, which is also the
     * fixture's empty-cell case.
     *
     * Authored as a literal `{ type: 'time' }` because there is no `Field.time`
     * builder — the same form `showcase_field_zoo.f_time` uses.
     */
    service_start: { type: 'time', label: 'Service Start' },
    quantity: Field.number({
      label: 'Qty',
      required: true,
      min: 0,
      defaultValue: 1,
      readonlyWhen: P`parent.status == 'paid'`,
    }),
    unit_price: Field.currency({
      label: 'Unit Price',
      min: 0,
      readonlyWhen: P`parent.status == 'paid'`,
      currencyConfig: LINE_CURRENCY,
    }),
    // Per-line attachment (objectui#2360): the inline line-item grid renders a
    // real upload cell for `file` fields — the "attach the receipt to each
    // expense line" pattern. Exercises upload-in-grid end-to-end (auto-derived
    // column, compact picker, persistence through the storage service).
    receipt: Field.file({ label: 'Receipt' }),
    // Amount = Qty × Unit Price. Kept as a *stored* currency column (so the
    // parent Invoice.total summary can roll it up — summary aggregation reads
    // stored columns, not on-read formula fields). The server computes a
    // stored field's `expression` on every insert and update, from the stored
    // line merged with the change, so a client-sent amount never stands: on a
    // paid invoice the locked quantity/unit_price keep the amount — and so the
    // total — frozen with them, with no `readonlyWhen` of its own. The line-item
    // grid renders it READ-ONLY and recomputes it live client-side as
    // quantity/unit_price change.
    amount: Field.currency({
      label: 'Amount',
      min: 0,
      expression: cel`record.quantity * record.unit_price`,
      currencyConfig: LINE_CURRENCY,
    }),
  },
});
