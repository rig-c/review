import {expect, test} from 'bun:test';
import {mediaReady} from '../web/job-session-inspection.ts';
import {loadJobVideo, referenceHash, seekJobVideo} from '../web/job-session-resources.ts';

test('#1487 reference hashes distinguish declared keys from the prototype', () => {
    for (const id of ['__proto__', 'constructor', 'toString', 'photo']) {
        const own = {[id]: 'a'.repeat(64)};
        expect(referenceHash(own, id)).toBe(own[id]);
        expect(referenceHash({}, id)).toBeUndefined();
        expect(referenceHash(Object.create(own), id)).toBeUndefined();
    }
});

function mediaFixture() {
    const listeners = new Map<string, () => void>();
    const events = {
        addEventListener(name: string, fn: () => void) { listeners.set(name, fn); },
        removeEventListener(name: string, fn: () => void) {
            if (listeners.get(name) === fn) listeners.delete(name);
        },
    };
    const starts: (number | string)[] = [];
    const signal = {...events, aborted: false};
    const video = {
        ...events,
        duration: 2,
        set src(value: string) { starts.push(value); throw Error('load failed'); },
        set currentTime(time: number) {
            starts.push(time);
            if (time === 1) throw Error('seek failed');
            listeners.get('seeked')?.();
        },
    };
    return {listeners, starts, media: video as unknown as HTMLVideoElement, signal: signal as unknown as AbortSignal};
}

test('#1487 synchronous video failures release the media and abort listeners before the next seek', async () => {
    const {listeners, starts, media, signal} = mediaFixture();
    await expect(loadJobVideo(media, 'fixture', signal)).rejects.toThrow('load failed');
    expect(listeners.size).toBe(0);
    await expect(seekJobVideo(media, 1, signal)).rejects.toThrow('seek failed');
    expect(listeners.size).toBe(0);
    await seekJobVideo(media, 2, signal);
    expect(starts).toEqual(['fixture', 1, 2]);
    expect(listeners.size).toBe(0);
});

test('#1487 video seek rejects nonfinite inputs and duration before starting a media wait', async () => {
    const {listeners, starts, media, signal} = mediaFixture();
    for (const value of [NaN, Infinity, -Infinity]) {
        await expect(seekJobVideo(media, value, signal)).rejects.toThrow('REFERENCE_OUT_OF_DOMAIN');
        Object.assign(media, {duration: value});
        await expect(seekJobVideo(media, 0, signal)).rejects.toThrow('REFERENCE_OUT_OF_DOMAIN');
        Object.assign(media, {duration: 2});
    }
    expect(starts).toEqual([]);
    await seekJobVideo(media, 0, signal);
    expect(starts).toEqual([0]);
    expect(listeners.size).toBe(0);
});

test('#1487 abort stops a pending media wait and an already aborted load never starts', async () => {
    const {listeners, starts, media, signal} = mediaFixture();
    const ready = mediaReady(media, 'loadeddata', signal);
    expect([...listeners.keys()]).toEqual(['loadeddata', 'error', 'abort']);
    Object.assign(signal, {aborted: true});
    listeners.get('abort')!();
    await expect(ready).rejects.toThrow('JOB_VISUAL_UNAVAILABLE');
    expect(listeners.size).toBe(0);
    await expect(loadJobVideo(media, 'fixture', signal)).rejects.toThrow('JOB_VISUAL_UNAVAILABLE');
    expect(starts).toEqual([]);
    expect(listeners.size).toBe(0);
});
