// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The `lab` app of the app-card tests. `objectstack.json` beside it is this file's `objectstack build` (19.1.0). */

import { defineStack } from '@objectstack/spec';

const reads = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };

export default defineStack({
  manifest: { id: 'com.example.lab', namespace: 'lab', version: '0.1.0', type: 'app', name: 'Lab', engines: { protocol: '^19' } },
  requires: ['analytics'],
  objects: [
    {
      name: 'lab_run',
      label: 'Run',
      pluralLabel: 'Runs',
      description: 'One day of sample processing on one bench.',
      sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name', required: true },
        bench: { type: 'text', label: 'Bench', required: true },
        processed_on: { type: 'date', label: 'Processed on', required: true },
        samples: { type: 'number', label: 'Samples', required: true },
        rejected: { type: 'boolean', label: 'Rejected', defaultValue: false },
        consumables: { type: 'number', label: 'Consumables cost' },
      },
    },
    {
      name: 'lab_calibration',
      label: 'Calibration',
      pluralLabel: 'Calibrations',
      description: 'Who calibrated which instrument, and when.',
      sharingModel: 'public_read',
      fields: {
        name: { type: 'text', label: 'Instrument', required: true },
        calibrated_by: { type: 'text', label: 'Calibrated by', required: true },
        calibrated_on: { type: 'date', label: 'Calibrated on', required: true },
      },
    },
    {
      name: 'lab_report',
      label: 'Monthly report',
      pluralLabel: 'Monthly reports',
      description: 'What the laboratory reports for a month.',
      sharingModel: 'public_read',
      fields: {
        name: { type: 'text', label: 'Month', required: true },
        pass_rate: { type: 'number', label: 'Pass rate', scale: 4 },
      },
    },
  ],
  datasets: [
    {
      name: 'lab_throughput',
      label: 'Throughput',
      description: 'Samples processed and what they cost.',
      object: 'lab_run',
      dimensions: [
        { name: 'bench', label: 'Bench', field: 'bench', type: 'string' },
        { name: 'processed_on', label: 'Processed on', field: 'processed_on', type: 'date' },
      ],
      measures: [
        { name: 'samples_done', label: 'Samples done', aggregate: 'sum', field: 'samples', filter: { rejected: false }, description: 'Samples processed, the rejected ones left out.' },
        { name: 'consumables_cost', label: 'Consumables cost', aggregate: 'sum', field: 'consumables', description: 'What the consumables of the runs cost.' },
      ],
    },
  ],
  permissions: [
    { name: 'lab_lead', label: 'Lab lead', objects: { lab_run: { ...reads, viewAllRecords: true }, lab_calibration: reads, lab_report: reads } },
    {
      name: 'lab_technician',
      label: 'Lab technician',
      objects: { lab_run: reads, lab_calibration: reads },
      fields: { 'lab_run.consumables': { readable: false, editable: false } },
      rowLevelSecurity: [{ name: 'own_bench', object: 'lab_run', operation: 'select', using: "bench == 'B'", enabled: true }],
    },
  ],
});
