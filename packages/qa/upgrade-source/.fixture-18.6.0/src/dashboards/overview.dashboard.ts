import * as UI from '@objectstack/spec/ui';

/**
 * Overview Dashboard
 */
const overviewDashboard: UI.Dashboard = {
  name: 'crm18_overview_dashboard',
  label: 'Overview Dashboard',
  widgets: [
    {
      id: 'accounts_total',
      type: 'metric',
      title: 'Accounts',
      dataset: 'crm18_accounts_by_industry',
      values: ['record_count'],
      layout: { x: 0, y: 0, w: 3, h: 2 },
    },
  ],
};

export default overviewDashboard;
