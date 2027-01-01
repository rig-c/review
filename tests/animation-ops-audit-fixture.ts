import { expect } from 'bun:test';
import { animationOpsText, applyAnimationOp, parseAnimationSourceOp, type AnimationOpBuilder } from '../src/animation-ops.ts';
import { APPLIED_ANIMATION_SCHEMA, parseAppliedContext } from '../src/applied-context.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';

const lane = { animation: 'turn', track: 0 } as const;
const middle = { ...lane, key: 1 };
const move = (time: number) => ({ ...middle, op: 'set_key_time', time } as const);
const set = (value: number) => ({ ...middle, op: 'set_key_value', value: [value] } as const);
const insert = (time: number) => ({ ...lane, op: 'insert_key', time, value: [4] } as const);
const shape = { ...lane, op: 'set_key_curve', key: 0 } as const;
const ease = { ...lane, op: 'set_key_ease', key: 0, ease: 'arc' } as const;
const rotation = {
  bone: 'root', property: 'rotate',
  keys: [{ t: 0, v: [1] }, { t: 0.5, v: [2] }, { t: 1, v: [3] }],
};

function source(tracks: readonly unknown[] = [rotation], easings: unknown = {}, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    spec: 'rigc-motion/1', easings,
    animations: { turn: { duration: 1, loop: false, tracks, ...extra } },
  });
}

const base = source();
function refuses(builder: AnimationOpBuilder, run: () => unknown, reason: string) {
  const before = { text: builder.text, ops: animationOpsText(builder.ops), dirty: builder.dirty };
  expect(run).toThrow(reason);
  expect({ text: builder.text, ops: animationOpsText(builder.ops), dirty: builder.dirty }).toEqual(before);
}

function applied(ops: readonly unknown[]) {
  const hash = sha256(base);
  const tool = { package: 'fixture', version: '1.0.0' };
  return {
    schema: APPLIED_ANIMATION_SCHEMA, buildId: hash, configHash: hash, modelHash: hash,
    animationsFrom: { path: 'motion.json', beforeSha256: hash, afterSha256: sha256(applyAnimationOp(base, set(7)).text) },
    ops, opsSha256: sha256(JSON.stringify(ops)), args: [],
    producer: tool, compiler: tool, files: null, line: null, check: null,
  };
}

function malformed(op: unknown) {
  expect(() => parseAnimationSourceOp(op, 'request[1]')).toThrow('request[1]');
  expect(() => parseAppliedContext(applied([set(7), op]))).toThrow('feedback.context.applied.ops[1]');
}

export { applied, base, ease, insert, lane, malformed, middle, move, refuses, rotation, set, shape, source };
