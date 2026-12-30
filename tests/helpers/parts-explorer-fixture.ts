import { readFile } from 'node:fs/promises';

export const PROBE_MP4_BASE64 =
  'AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA3Jtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACnXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAIAAAACAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAhVtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAADAAAAAwAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAHAbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABgHN0YmwAAACoc3RzZAAAAAAAAAABAAAAmHZwMDkAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAIAAgAEgAAABIAAAAAAAAAAEXTGF2YzYzLjEuMTAyIGxpYnZweC12cDkAAAAAAAAAAAAY//8AAAAUdnBjQwEAAAAACoICAgIAAAAAAApmaWVsAQAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAB9AAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAGAAAAgAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAGAAAAAEAAAB0c3RzegAAAAAAAAAAAAAAGAAAACgAAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADwAAAA8AAAAPAAAADgAAAA8AAAAPAAAADwAAABRzdGNvAAAAAAAAAAEAAAOeAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2My4xLjEwMgAAAAhmcmVlAAABiG1kYXSCSYNCAAHwAfYAOCQcGEIAADBgAAAQ3//81M3/////sUwf////joAAhgBAkpwASUAAAyAAAENAhgBAkpwASsAAAyAAAENAhgBAkpwAScAAAyAAAENAhgBAkpwASKAAAyAAAENAhgBAkpwAR4AAAyAAAENAhgBAkpwARuAAAyAAAENAhgBAkpwARkAAAyAAAENAhgBAkpwARcAAAyAAAENAhgBAkpwARUAAAyAAAENAhgDAkpwAQQAAAyAAAENAhgBAkpwAROAAAyAAAENAhgBAkpwARGAAAyAAAENAhgBAkpwARAAAAyAAAENAhgBAkpwAQ6AAAyAAAENAhgBAkpwAQ0AAAyAAAENAhgBAkpwAQwAAAyAAAENAhgBAkpwAQsAAAyAAAENAhgBAkpwAQoAAAyAAAENAhgBAkpwAQkAAAyAAAENAhgDAkpwAQAAAAgAAQ0CGAECSnABCAAADIAAAQ0CGAECSnABB4AADIAAAQ0CGAECSnABBwAADIAAAQ0A=';

const SELF_CONTAINED_SLOTS = [
  { name: 'hair_back', kind: 'mesh' as const, hasRegion: true },
  { name: 'hairpin', kind: 'mesh' as const, hasRegion: true },
  { name: 'collar_back', kind: 'region' as const, hasRegion: true },
  { name: 'neck', kind: 'mesh' as const, hasRegion: true },
  { name: 'topwear', kind: 'mesh' as const, hasRegion: true },
  { name: 'ear_r', kind: 'region' as const, hasRegion: true },
  { name: 'ear_l', kind: 'region' as const, hasRegion: true },
  { name: 'face', kind: 'mesh' as const, hasRegion: true },
  { name: 'nose', kind: 'region' as const, hasRegion: true },
  { name: 'mouth', kind: 'region' as const, hasRegion: true },
  { name: 'eyewhite_r', kind: 'region' as const, hasRegion: true },
  { name: 'eyewhite_l', kind: 'region' as const, hasRegion: true },
  { name: 'iris_r', kind: 'region' as const, hasRegion: true },
  { name: 'iris_l', kind: 'region' as const, hasRegion: true },
  { name: 'lash_r', kind: 'region' as const, hasRegion: true },
  { name: 'lash_l', kind: 'region' as const, hasRegion: true },
  { name: 'brow_l', kind: 'region' as const, hasRegion: true },
  { name: 'hair_front', kind: 'mesh' as const, hasRegion: true },
  { name: 'hem_ownership_lower_back_drape_panel', kind: 'region' as const, hasRegion: true },
  { name: 'no_region_fallback_slot', kind: 'region' as const, hasRegion: false },
];

export async function buildTwentySlotModel(variant: 'a' | 'b' = 'a'): Promise<string> {
  const raw = JSON.parse(
    await readFile(new URL('../fixtures/strip-probe/build/skeleton.model.json', import.meta.url), 'utf8'),
  );
  const baseRegion = structuredClone(raw.skins[0].attachments.rigid.rigid);
  const baseMesh = structuredClone(raw.skins[0].attachments.mesh.mesh);

  const slots: unknown[] = [];
  const attachments: Record<string, unknown> = {};
  const slotNames: string[] = [];
  const meshBones = new Set<string>(['mesh']);
  const meshes: unknown[] = [];
  const meshKinds: Record<string, string> = {};
  const meshDeclaredBones: Record<string, string[]> = {};

  for (const spec of SELF_CONTAINED_SLOTS) {
    slotNames.push(spec.name);
    const bone = spec.kind === 'mesh' ? 'mesh' : 'rigid';
    slots.push({
      name: spec.name,
      bone,
      setup: spec.hasRegion ? spec.name : null,
    });
    if (spec.kind === 'mesh') {
      const att = structuredClone(baseMesh);
      att.path = 'mesh';
      attachments[spec.name] = { [spec.name]: att };
      meshes.push({
        slot: spec.name,
        kind: 'authored',
        attachments: [spec.name],
        vertices: 4,
        triangles: 2,
        bones: ['mesh'],
        coverage: 1,
        overshoot: 0,
      });
      meshKinds[spec.name] = 'authored';
      meshDeclaredBones[spec.name] = ['mesh'];
    } else {
      const att = structuredClone(baseRegion);
      att.path = 'rigid';
      attachments[spec.name] = { [spec.name]: att };
    }
  }

  raw.slots = slots;
  raw.skins[0].attachments = attachments;
  raw.editorOrder.skins[0].slots = [...slotNames];
  raw.rig.slotOrder = [...slotNames];
  raw.meshBones = [...meshBones];
  raw.meshes = meshes;
  raw.rig.meshKinds = meshKinds;
  raw.rig.meshDeclaredBones = meshDeclaredBones;

  return JSON.stringify(raw, null, variant === 'a' ? 2 : 0);
}
