import {
  type ProjectRecord,
  type RecordOptionResult,
  type RecordPartsIdentity,
  type RecordPlanResult,
} from '../../src/job-contract.ts';

export const sha = (digit: string): string => digit.repeat(64);

export const recordIdentity: ProjectRecord = {
  path: 'project.json',
  sha256: sha('a'),
};

export const optionSelection: RecordOptionResult = {
  kind: 'option-set',
  questionId: 'post_composition',
  setId: 'set_current_1',
};

export const planSelection: RecordPlanResult = {
  kind: 'plan',
};

export const optionFile = {
  path: 'evidence/interview/set_current_1.json',
  sha256: sha('b'),
} as const;

export const inputFileA = {
  path: 'inputs/reference-b.png',
  sha256: sha('c'),
} as const;

export const inputFileB = {
  path: 'inputs/reference-a.png',
  sha256: sha('d'),
} as const;

export const closureFiles = [
  optionFile,
  inputFileB,
  inputFileA,
  recordIdentity,
] as const;

export const sealedParts: RecordPartsIdentity = {
  name: '@rig-c/parts',
  version: '2.25.1',
  integrity: 'sha512-contract-parts-integrity',
};
