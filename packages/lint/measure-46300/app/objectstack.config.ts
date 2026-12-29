import { defineStack, cel } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
const order = ObjectSchema.create({ name: 'demo_order', label: 'Order', pluralLabel: 'Orders', sharingModel: 'private', nameField: 'name',
  fields: { name: Field.text({ label: 'Name', required: true }), factor: Field.number({ label: 'Factor' }),
    total: Field.summary({ label: 'Total', summaryOperations: { object: 'demo_order_line', field: 'amount', function: 'sum' } }) } });
const line = ObjectSchema.create({ name: 'demo_order_line', label: 'Order Line', pluralLabel: 'Order Lines', sharingModel: 'controlled_by_parent', nameField: 'name',
  fields: { name: Field.text({ label: 'Name' }), demo_order: Field.masterDetail('demo_order', { label: 'Order', required: true }), qty: Field.number({ label: 'Quantity' }),
    amount: Field.number({ label: 'Amount', expression: cel`record.qty * record.demo_order.factor` }) } });
const customer = ObjectSchema.create({ name: 'demo_customer', label: 'Customer', pluralLabel: 'Customers', sharingModel: 'private', nameField: 'name',
  fields: { name: Field.text({ label: 'Name', required: true }), rate: Field.number({ label: 'Rate' }) } });
const bill = ObjectSchema.create({ name: 'demo_bill', label: 'Bill', pluralLabel: 'Bills', sharingModel: 'public_read', nameField: 'name',
  fields: { name: Field.text({ label: 'Name', required: true }), total: Field.summary({ label: 'Total', summaryOperations: { object: 'demo_bill_line', field: 'amount', function: 'sum' } }) } });
const billLine = ObjectSchema.create({ name: 'demo_bill_line', label: 'Bill Line', pluralLabel: 'Bill Lines', sharingModel: 'controlled_by_parent', nameField: 'name',
  fields: { name: Field.text({ label: 'Name' }), demo_bill: Field.masterDetail('demo_bill', { label: 'Bill', required: true }), customer: Field.lookup('demo_customer', { label: 'Customer' }), qty: Field.number({ label: 'Quantity' }),
    amount: Field.number({ label: 'Amount', expression: cel`record.qty * record.customer.rate` }) } });
export default defineStack({ manifest: { id: 'com.example.demo', name: 'demo', namespace: 'demo', version: '1.0.0', type: 'app' }, objects: [order, line, customer, bill, billLine],
  permissions: [{ name: 'demo_clerk', label: 'Clerk', objects: {
    demo_order: { allowRead: true }, demo_order_line: { allowRead: true },
    demo_customer: { allowRead: true, readScope: 'org' }, demo_bill: { allowRead: true }, demo_bill_line: { allowRead: true } } }] });
