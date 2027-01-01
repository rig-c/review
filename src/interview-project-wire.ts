import {boundBytes, literalPath, type SetRef} from './interview-project-files.ts';
import {record} from './value-checks.ts';

export const invalid = (message: string): never => {throw new Error('INTERVIEW_CHOICE_INVALID: ' + message);};
export const stale = (message: string): never => {throw new Error('INTERVIEW_OPTIONS_STALE: ' + message);};

export function binding(value: unknown): SetRef {
  const {path, sha256} = record(value) ?? {};
  if (!literalPath(path) || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return invalid('Malformed file binding');
  return {path, sha256};
}

export function jsonObject(bytes: Buffer): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  return record(value) ?? invalid('Expected a JSON object');
}

export function readSet(root: string, ref: SetRef): Record<string, unknown> {
  try {
    if (['derived', 'outputs', 'scratch', 'node_modules', '.git'].includes(ref.path.split('/')[0]!)) throw new Error('Option files require retained storage');
    return jsonObject(boundBytes(root, ref));
  } catch (error) {
    if (error instanceof Error && error.message === 'Raw SHA-256 differs') return stale(ref.path);
    throw new Error('INTERVIEW_OPTIONS_FILE: ' + ref.path);
  }
}
