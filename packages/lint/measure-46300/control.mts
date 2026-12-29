import { detectStoredCopies } from '/home/user/objectstack-issue-46300/packages/lint/src/validate-stored-copy-visibility.ts';
const mk = (accountExtra, set) => ({ objects: [
  { name: 'account', fields: { name: { type: 'text' } }, ...accountExtra },
  { name: 'invoice', sharingModel: 'public_read', fields: { account: { type: 'lookup', reference: 'account' }, account_name: { type: 'text', expression: { dialect: 'cel', source: 'record.account.name' } } } } ],
  permissions: [{ name: 'clerk', objects: { account: { allowRead: true, ...set?.acc }, invoice: { allowRead: true } }, ...set?.top }] });
const run = (n, s) => console.log(n, JSON.stringify(detectStoredCopies(s).hits));
run('policy', mk({ sharingModel: 'public_read' }, { top: { rowLevelSecurity: [{ name: 'own_region', object: 'account', operation: 'select', using: 'x == 1' }] } }));
run('defaultRowScope', mk({ sharingModel: 'public_read', defaultRowScope: { operation: 'select', using: 'x == 1' } }));
run('private', mk({ sharingModel: 'private' }));
run('undeclared model', mk({}));
run('public (negative)', mk({ sharingModel: 'public_read' }));
run('private + readScope org', mk({ sharingModel: 'private' }, { acc: { readScope: 'org' } }));
run('private + viewAll (negative)', mk({ sharingModel: 'private' }, { acc: { viewAllRecords: true } }));
run('field hidden (negative)', mk({ sharingModel: 'private' }, { top: { fields: { 'invoice.account_name': { readable: false } } } }));
