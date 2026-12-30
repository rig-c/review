import { jobAndScene } from './catalog/job-and-scene-en.ts';
import { fragments } from './catalog/fragments-en.ts';
import { uiAC } from './catalog/ui-a-c-en.ts';
import { uiDL } from './catalog/ui-d-l-en.ts';
import { uiMR } from './catalog/ui-m-r-en.ts';
import { uiSZ } from './catalog/ui-s-z-en.ts';
import { diagnosticsAM } from './catalog/diagnostics-a-m-en.ts';
import { diagnosticsNZ } from './catalog/diagnostics-n-z-en.ts';
import { templates } from './catalog/templates-en.ts';
import { inspection } from './catalog/inspection-en.ts';

export const enCatalog: Readonly<Record<string, string>> = {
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
