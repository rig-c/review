import type {SetRef} from './interview-project-files.ts';
import {record} from './value-checks.ts';

type DiagnosticCode = 'INTERVIEW_OPTIONS_STALE' | 'INTERVIEW_OPTIONS_SCENE_LEGACY';

export interface InterviewDiagnostic {
  code: DiagnosticCode;
  question: string;
  record: string;
  ref: SetRef;
  at?: string;
}

/** A completed decision is evaluated independently of the owner answer's instant. */
export function interviewDecision(answer: Record<string, unknown> | undefined) {
  const decision = record(answer?.agent_decision);
  if (!decision) return undefined;
  const completed = ['at', 'value', 'fragments'].some(key => Object.hasOwn(decision, key));
  return {original: decision, completed, at: completed && typeof decision.at === 'string' ? decision.at : null};
}

/** Both diagnostic views describe the same source record and evaluation instant. */
export function interviewDiagnostic(code: DiagnosticCode, row: {
  questionId: string; record: string; ref: SetRef; at: string | null;
}) {
  const {questionId: question, record, ref, at} = row;
  return {
    historical: {code, question, record, ref, ...(at !== null ? {at} : {})},
    wire: code === 'INTERVIEW_OPTIONS_STALE' ? {record, at, code, severity: 'error' as const}
      : {record, at, code, severity: 'warning' as const},
  };
}
