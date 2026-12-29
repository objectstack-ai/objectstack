import * as UI from '@objectstack/spec/ui';

export const RepairApp: UI.App = {
  name: 'repair',
  label: '设备报修',
  icon: 'wrench',
  navigation: [
    { id: 'nav_overview', type: 'dashboard', dashboardName: 'repair_overview', label: '维修概览', icon: 'layout-dashboard' },
    { id: 'nav_tickets', type: 'object', objectName: 'repair_ticket', label: '报修单', icon: 'wrench' },
    { id: 'nav_equipment', type: 'object', objectName: 'repair_equipment', label: '设备', icon: 'cog' },
    { id: 'nav_parts', type: 'object', objectName: 'repair_part', label: '配件', icon: 'package' },
    { id: 'nav_report', type: 'report', reportName: 'tickets_by_equipment', label: '按设备统计', icon: 'chart-column' },
  ],
};
