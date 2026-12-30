import { jobAndScene } from './catalog/job-and-scene-ko.ts';
import { fragments } from './catalog/fragments-ko.ts';
import { uiAC } from './catalog/ui-a-c-ko.ts';
import { uiDL } from './catalog/ui-d-l-ko.ts';
import { uiMR } from './catalog/ui-m-r-ko.ts';
import { uiSZ } from './catalog/ui-s-z-ko.ts';
import { diagnosticsAM } from './catalog/diagnostics-a-m-ko.ts';
import { diagnosticsNZ } from './catalog/diagnostics-n-z-ko.ts';
import { templates } from './catalog/templates-ko.ts';
import { inspection } from './catalog/inspection-ko.ts';

export const koCatalog: Readonly<Record<string, string>> = {
  ...jobAndScene,
  ...fragments,
  ...uiAC,
  ...uiDL,
  ...uiMR,
  ...uiSZ,
  ...diagnosticsAM,
  ...diagnosticsNZ,
  ...templates,
  ...inspection,
};
