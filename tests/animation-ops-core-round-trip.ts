import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AnimationOpBuilder, classifyAnimationTracks, cleanMotionNumber, seedCubicCurve } from '../src/animation-ops.ts';
import { applyAnimationOps } from './helpers/animation-inspection.ts';
import { sha256 } from './helpers/animation-ops-fixture.ts';

const PUBLIC_MOTION_FIXTURES = [
  {
    name: 'tests/fixtures/motion/demo.json',
    url: new URL('./fixtures/motion/demo.json', import.meta.url),
    expectedBytes: 12405,
    expectedSha256: '06cd485f2b8a2a3ecd998578a40ab7c89017c85120bc801bf802bf7cb452e321',
  },
  {
    name: 'tests/fixtures/motion/scarf.json',
    url: new URL('./fixtures/motion/scarf.json', import.meta.url),
    expectedBytes: 12408,
    expectedSha256: '6871fbda0ca807ad9329d0cc8087135a6f3d825b27a99569757b10ee84e2f66d',
  },
  {
    name: 'tests/fixtures/motion/reference-sample.json',
    url: new URL('./fixtures/motion/reference-sample.json', import.meta.url),
    expectedBytes: 486,
    expectedSha256: '7cc99657a0f98c566a8c127cb1b04fe85bf590fe1f81c9834aea589557ef8f58',
  },
  {
    name: 'tests/fixtures/motion/hello.anim.json',
    url: new URL('./fixtures/motion/hello.anim.json', import.meta.url),
    expectedBytes: 43193,
    expectedSha256: 'd3cf89e7f0a7a94a080e0f0cd4fd50aee2ff0fb00935af6bbbecf318e6edcbec',
  },
] as const;

function loadPublicMotionFiles(): Array<{
  name: string;
  text: string;
  expectedBytes: number;
  expectedSha256: string;
}> {
  return PUBLIC_MOTION_FIXTURES.map((fixture) => ({
    name: fixture.name,
    text: readFileSync(fixture.url, 'utf8'),
    expectedBytes: fixture.expectedBytes,
    expectedSha256: fixture.expectedSha256,
  }));
}

test('round-trip, edit-and-revert, and inverse op chains are byte-identical across all 4 public files', () => {
  const files = loadPublicMotionFiles();
  expect(files).toHaveLength(4);

  for (const file of files) {
    expect(Buffer.byteLength(file.text, 'utf8')).toBe(file.expectedBytes);
    expect(sha256(file.text)).toBe(file.expectedSha256);

    // 1. Unedited round-trip
    const unedited = applyAnimationOps(file.text, []);
    expect(unedited.text).toBe(file.text);
    expect(unedited.changedSpans).toEqual([]);
    expect(sha256(unedited.text)).toBe(file.expectedSha256);

    const doc = JSON.parse(file.text) as {
      animations: Record<
        string,
        {
          duration: number;
          tracks: Array<{
            bone?: string;
            property: string;
            keys: Array<{ t: number; v: number[]; curve?: number[] | 'stepped'; ease?: string }>;
          }>;
        }
      >;
    };

    for (const [animName, anim] of Object.entries(doc.animations)) {
      const classifications = classifyAnimationTracks(doc, animName);
      for (const cls of classifications) {
        if (!cls.editable) continue;
        const track = anim.tracks[cls.trackIndex]!;
        const keys = track.keys;
        const kIdx = Math.min(1, keys.length - 1);
        const key = keys[kIdx]!;
        const prevT = kIdx > 0 ? keys[kIdx - 1]!.t : 0;
        const nextT = kIdx + 1 < keys.length ? keys[kIdx + 1]!.t : key.t + 0.5;
        const midT = cleanMotionNumber(((kIdx > 0 ? prevT : key.t) + nextT) / 2);

        // 2. set_key_time + inverse set_key_time
        if (midT > prevT && (kIdx + 1 >= keys.length || midT < nextT) && midT !== key.t) {
          const retimed = applyAnimationOps(file.text, [
            { op: 'set_key_time', animation: animName, track: cls.trackIndex, key: kIdx, time: midT },
            { op: 'set_key_time', animation: animName, track: cls.trackIndex, key: kIdx, time: key.t },
          ]);
          expect(sha256(retimed.text), `${file.name} ${animName}#${cls.trackIndex} time inverse`).toBe(
            file.expectedSha256,
          );
        }

        // 3. set_key_value (fractional delta +2.5) + inverse set_key_value
        const shiftedV = key.v.map((v) => cleanMotionNumber(v + 2.5));
        const revalued = applyAnimationOps(file.text, [
          { op: 'set_key_value', animation: animName, track: cls.trackIndex, key: kIdx, value: shiftedV },
          { op: 'set_key_value', animation: animName, track: cls.trackIndex, key: kIdx, value: key.v },
        ]);
        expect(sha256(revalued.text), `${file.name} ${animName}#${cls.trackIndex} value inverse`).toBe(
          file.expectedSha256,
        );

        // 4. set_key_curve + inverse set_key_curve on key 0
        if (keys.length >= 2) {
          const k0 = keys[0]!;
          const k1 = keys[1]!;
          const seeded = seedCubicCurve(k0.t, k0.v, k1.t, k1.v);
          const origCurve = k0.curve ?? null;
          const recurved = applyAnimationOps(file.text, [
            { op: 'set_key_curve', animation: animName, track: cls.trackIndex, key: 0, curve: 'stepped' },
            { op: 'set_key_curve', animation: animName, track: cls.trackIndex, key: 0, curve: seeded },
            { op: 'set_key_curve', animation: animName, track: cls.trackIndex, key: 0, curve: origCurve },
          ]);
          expect(sha256(recurved.text), `${file.name} ${animName}#${cls.trackIndex} curve inverse`).toBe(
            file.expectedSha256,
          );
        }

        // 5. insert_key + inverse delete_key
        if (keys.length >= 2) {
          const insT = cleanMotionNumber((keys[0]!.t + keys[1]!.t) / 2);
          if (insT > keys[0]!.t && insT < keys[1]!.t) {
            const insDel = applyAnimationOps(file.text, [
              {
                op: 'insert_key',
                animation: animName,
                track: cls.trackIndex,
                time: insT,
                value: keys[0]!.v,
              },
              {
                op: 'delete_key',
                animation: animName,
                track: cls.trackIndex,
                key: 1,
              },
            ]);
            expect(sha256(insDel.text), `${file.name} ${animName}#${cls.trackIndex} insert/delete`).toBe(
              file.expectedSha256,
            );
          }
        }

        // 6. OpBuilder multi-step undo & revert
        const builder = new AnimationOpBuilder(file.text);
        expect(builder.dirty).toBe(false);
        builder.apply({
          op: 'set_key_value',
          animation: animName,
          track: cls.trackIndex,
          key: kIdx,
          channel: 0,
          value: cleanMotionNumber(key.v[0]! - 3.25),
        });
        expect(builder.dirty).toBe(true);
        const afterFirst = builder.text;
        expect(afterFirst).not.toBe(file.text);

        if (keys.length >= 2) {
          builder.apply({
            op: 'set_key_curve',
            animation: animName,
            track: cls.trackIndex,
            key: 0,
            curve: 'stepped',
          });
          expect(builder.ops).toHaveLength(2);
          expect(builder.undo()).toBe(true);
          expect(builder.text).toBe(afterFirst);
        }
        expect(builder.undo()).toBe(true);
        expect(builder.dirty).toBe(false);
        expect(sha256(builder.text)).toBe(file.expectedSha256);

        builder.apply({
          op: 'set_key_value',
          animation: animName,
          track: cls.trackIndex,
          key: 0,
          value: keys[0]!.v.map((v) => v + 10),
        });
        expect(sha256(builder.revert())).toBe(file.expectedSha256);
      }
    }
  }
});
