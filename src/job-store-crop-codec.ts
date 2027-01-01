import {record} from './value-checks.ts';

const referenceKey = '_jobCommentCrops';
type Refuse = () => never;

export function assertSerializableJobValue(holder: object, key: string, item: unknown, refuse: Refuse): void {
  if (item === undefined || typeof item === 'function' || typeof item === 'symbol' ||
      typeof item === 'bigint' || typeof item === 'number' && !Number.isFinite(item) ||
      Array.isArray(holder) && !Object.hasOwn(holder, key)) refuse();
}

export function assertUnpackedJobCrops(value: unknown, refuse: Refuse): void {
  const document = record(value);
  if (document && Object.hasOwn(document, referenceKey)) refuse();
}

export function packJobCropReferences(
  value: unknown,
  cropHash: (owner: unknown) => string | undefined,
  refuse?: Refuse,
): string {
  const paths = new WeakMap<object, string[]>(), references: [string[], string][] = [];
  const text = JSON.stringify(value, function(this: object, key, item: unknown) {
    // Only the replacer's root holder is untracked. An empty property name is a real path segment.
    const parent = paths.get(this);
    if (refuse) {
      assertSerializableJobValue(this, key, item, refuse);
      if (!parent) assertUnpackedJobCrops(item, refuse);
    }
    const path = parent ? [...parent, key] : [];
    if (item && typeof item === 'object') paths.set(item, path);
    if (key === 'png' && typeof item === 'string' && item.startsWith('data:image/png;base64,')) {
      const sha256 = cropHash(this);
      if (sha256 !== undefined) {
        references.push([path, sha256]);
        return 'job-crop:' + sha256;
      }
    }
    return item;
  });
  if (!references.length) return text;
  const packed = JSON.parse(text);
  packed[referenceKey] = references;
  return JSON.stringify(packed);
}

export function restoreJobCropReferences<T>(value: T, readCrop: (sha256: string) => Buffer, refuse: Refuse): T {
  if (value == null) refuse();
  const packed = record(value);
  if (!packed || !Object.hasOwn(packed, referenceKey)) return value;
  const references = packed[referenceKey];
  if (!Array.isArray(references) || references.length === 0) return refuse();
  delete packed[referenceKey];
  const cache = new Map<string, string>();
  for (const reference of references) {
    if (!Array.isArray(reference) || reference.length !== 2) return refuse();
    const [path, sha256]: [unknown, unknown] = [reference[0], reference[1]];
    if (!Array.isArray(path) || !path.every(key => typeof key === 'string') || path.at(-1) !== 'png' ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return refuse();
    let owner: unknown = packed;
    for (const key of path.slice(0, -1)) {
      if (!owner || typeof owner !== 'object' || !Object.hasOwn(owner, key)) return refuse();
      owner = (owner as Record<string, unknown>)[key];
    }
    const crop = record(owner);
    if (crop?.png !== 'job-crop:' + sha256 || crop.sha256 !== sha256 ||
        crop.path !== `comment-crops/${sha256}.png`) return refuse();
    if (!cache.has(sha256)) cache.set(sha256, 'data:image/png;base64,' + readCrop(sha256).toString('base64'));
    crop.png = cache.get(sha256);
  }
  return value;
}
