import { defineDataset } from '@objectstack/spec/ui';

/**
 * Accounts by Industry — the numbers the overview dashboard shows.
 */
const accountsByIndustryDataset = defineDataset({
  name: 'crm18_accounts_by_industry',
  label: 'Accounts by Industry',
  object: 'crm18_account',

  dimensions: [
    { name: 'industry', field: 'industry', synonyms: ['Industry'] },
  ],

  measures: [
    { name: 'record_count', label: 'Records', aggregate: 'count', synonyms: ['Accounts'] },
  ],
});

export default accountsByIndustryDataset;
