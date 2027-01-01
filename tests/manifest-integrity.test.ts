import {expect, test} from 'bun:test';
import {parseManifest} from '../src/manifest.ts';

const base = {schema: 'rig-review/1', title: 'Motion study', id: 'study', revision: 'v1'};

test('a manifest and its list entries must declare their own identity', () => {
  const animation = {id: 'constructor', duration: 0};
  const own = {...base, ['__proto__']: {id: 'unused'}, animations: [animation]};
  expect(parseManifest(own).animations[0].id).toBe(animation.id);
  expect(() => parseManifest(Object.create(own))).toThrow();
  expect(() => parseManifest({...base, animations: [Object.create(animation)]})).toThrow('animations[0]');
});

test('empty manifest lists are valid but missing or inherited slots cannot supply entries', () => {
  const clips = [{id: 'clip', path: 'clip.wav'}];
  const read = (list: unknown[]) => parseManifest({...base, audio: {clips: list}});
  expect(read([]).audio.clips).toHaveLength(0);
  expect(read(clips).audio.clips[0].path).toBe('clip.wav');
  const sparse = new Array<unknown>(1);
  expect(() => read(sparse)).toThrow('audio.clips[0]');
  Object.setPrototypeOf(sparse, clips);
  expect(() => read(sparse)).toThrow('audio.clips[0]');
});

test('manifest time remains finite and nonnegative while camera offsets may be negative', () => {
  const checkpoint = {id: 'start', title: 'Start', camera: {zoom: 1, x: -1, y: 0}};
  const read = (time: number) => parseManifest({...base, checkpoints: [{...checkpoint, time}]});
  expect(read(0).checkpoints[0].camera).toEqual(checkpoint.camera);
  for (const time of [-1, NaN, Infinity, -Infinity, JSON.parse('1e400')]) {
    expect(() => read(time)).toThrow('checkpoints[0].time');
  }
  expect(() => parseManifest({...base, checkpoints: [{...checkpoint, camera: Object.create(checkpoint.camera)}]}))
    .toThrow('checkpoints[0].camera');
});
