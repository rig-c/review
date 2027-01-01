import {id, list, numberField as number, optionalString, type ReviewManifest} from './manifest-fields.ts';
import {validatePoseSequence} from './pose.ts';
import {fail} from './report.ts';
import {object} from './value-checks.ts';

export function validateManifestReferences(manifest: ReviewManifest): void {
  for (const c of manifest.checkpoints) {
    if (c.reference && !manifest.references.some(r => r.id === c.reference)) fail(`checkpoint ${c.id}.reference`, 'declared reference id');
    if (c.animation && !manifest.animations.some(a => a.id === c.animation)) fail(`checkpoint ${c.id}.animation`, 'declared animation id');
  }
  for (const c of manifest.audio.cues) {
    if (!manifest.audio.clips.some(a => a.id === c.clip)) fail(`cue ${c.id}.clip`, 'declared audio clip id');
    if (c.animation && !manifest.animations.some(a => a.id === c.animation)) fail(`cue ${c.id}.animation`, 'declared animation id');
  }
  for (const a of manifest.axes) {
    if (a.min >= a.max) fail(`axis ${a.id}`, 'min < max');
    if (!manifest.animations.some(v => v.id === a.animation)) fail(`axis ${a.id}.animation`, 'declared animation id');
  }
  for (const c of manifest.checkpoints) {
    const axis = c.axis;
    if (!axis) continue;
    const declaration = manifest.axes.find(a => a.id === axis.id);
    if (!declaration) fail(`checkpoint ${c.id}.axis`, 'declared axis id');
    if (axis.value < declaration.min || axis.value > declaration.max)
      fail(`checkpoint ${c.id}.axis.value`, `number in [${declaration.min}, ${declaration.max}]`);
  }
}

export function validatePoseReference(bytes: Buffer, referenceId: string): void {
  const label = `pose ${referenceId}`;
  const pose = object(JSON.parse(bytes.toString('utf8')), label);
  if (pose.spec === 'rig-pose-sequence/1') {
    validatePoseSequence(pose, label);
    return;
  }
  if (pose.schema !== 'rig-review-pose/1' || pose.coordinateSystem !== 'image-pixels-y-down')
    fail(label, 'rig-review-pose/1 with image-pixels-y-down coordinates');
  number(pose.width, label + '.width', Number.EPSILON);
  number(pose.height, label + '.height', Number.EPSILON);
  const joints = list(pose.joints, label + '.joints', (v, f) => ({
    id: id(v.id, f + '.id'),
    x: number(v.x, f + '.x', -Number.MAX_VALUE),
    y: number(v.y, f + '.y', -Number.MAX_VALUE),
    parent: optionalString(v.parent, f + '.parent'),
  }));
  for (const joint of joints) {
    if (joint.parent && !joints.some(v => v.id === joint.parent && v.id !== joint.id))
      fail(`${label} joint ${joint.id}.parent`, 'another declared joint id');
  }
}
