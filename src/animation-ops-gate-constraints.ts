import { isObject as isRecord } from './setup-mesh.ts';

export interface BoneConstraintInfo {
  name: string;
  kind: 'physics' | 'ik' | 'transform' | 'path' | 'slider';
}

/**
 * Inspect a compiled `rigc-compiled/3` model document to determine whether `boneName`
 * is driven by a constraint (`physics`, `ik`, `transform`, `path`, or `slider`).
 */
export function findBoneConstraint(
  modelDocument: unknown,
  boneName: string,
): BoneConstraintInfo | null {
  if (!isRecord(modelDocument) || !boneName) return null;
  const animations = Array.isArray(modelDocument.animations) ? modelDocument.animations : [];
  const checkConstraint = (
    raw: unknown,
    fallbackKind?: BoneConstraintInfo['kind'],
  ): BoneConstraintInfo | null => {
    if (!isRecord(raw) || typeof raw.name !== 'string') return null;
    const rec = isRecord(raw.record) ? raw.record : raw;
    const kind = (
      typeof raw.kind === 'string'
        ? raw.kind
        : typeof raw.type === 'string'
          ? raw.type
          : typeof rec.kind === 'string'
            ? rec.kind
            : typeof rec.type === 'string'
              ? rec.type
              : fallbackKind
    ) as BoneConstraintInfo['kind'] | undefined;
    if (!kind) return null;
    const boneField =
      typeof rec.bone === 'string'
        ? rec.bone
        : typeof raw.bone === 'string'
          ? raw.bone
          : undefined;
    const bonesField = Array.isArray(rec.bones)
      ? rec.bones
      : Array.isArray(raw.bones)
        ? raw.bones
        : undefined;
    if (kind === 'physics' && boneField === boneName) {
      return { name: raw.name, kind: 'physics' };
    }
    if (
      (kind === 'ik' || kind === 'transform' || kind === 'path') &&
      (boneField === boneName || (bonesField !== undefined && bonesField.includes(boneName)))
    ) {
      return { name: raw.name, kind };
    }
    if (kind === 'slider') {
      if (boneField === boneName || (bonesField !== undefined && bonesField.includes(boneName))) {
        return { name: raw.name, kind: 'slider' };
      }
      if (
        isRecord(rec.timelines) &&
        Array.isArray(rec.timelines.bones) &&
        rec.timelines.bones.some((b) => isRecord(b) && b.name === boneName)
      ) {
        return { name: raw.name, kind: 'slider' };
      }
      const animName =
        typeof rec.animation === 'string'
          ? rec.animation
          : typeof raw.animation === 'string'
            ? raw.animation
            : undefined;
      if (animName) {
        const sliderAnim = animations.find(
          (a) => isRecord(a) && a.name === animName && Array.isArray(a.bones),
        ) as { bones?: unknown[] } | undefined;
        if (sliderAnim?.bones?.some((b) => isRecord(b) && b.name === boneName)) {
          return { name: raw.name, kind: 'slider' };
        }
      }
    }
    return null;
  };
  if (Array.isArray(modelDocument.constraints)) {
    for (const raw of modelDocument.constraints) {
      const hit = checkConstraint(raw);
      if (hit) return hit;
    }
  }
  for (const [field, kind] of [
    ['physics', 'physics'],
    ['ik', 'ik'],
    ['transform', 'transform'],
    ['path', 'path'],
    ['sliders', 'slider'],
  ] as const) {
    const list = modelDocument[field];
    if (Array.isArray(list)) {
      for (const raw of list) {
        const hit = checkConstraint(raw, kind);
        if (hit) return hit;
      }
    }
  }
  return null;
}
