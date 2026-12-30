import { type PartsViewPackage, PARTS_NOTE_LIMIT, type PartOutcome, type LegacyVerdictSchema, PARTS_VERDICT_SCHEMA } from './parts-view-types.ts';
import { refuse } from './correction-handoff.ts';
import { record } from './value-checks.ts';
import { itemNames, type LegacyPartsVerdictRecord, type LegacyPartsVerdictView, type PartsVerdict } from './parts-view-verdict.ts';
import { type PartsIssue } from './parts-comment.ts';
import { validateStoredPartsComment } from './parts-comment-crops.ts';
import { verdictSource } from './parts-view-source.ts';

/** Decode-only reader for legacy /1, /2 and /3 files: /1 comments become /2 item issues; uncommented flagged rows and pending open read-only. */
export async function decodeLegacyVerdict(
  pkg: PartsViewPackage,
  v: Record<string, unknown>,
  version: string,
  date: Date,
  by: string | null,
) {
  const status = v.status;
  if (status !== 'pending' && status !== 'approved' && status !== 'changes-requested') {
    return refuse('PARTS_VERDICT_INVALID', 'status is pending, approved or changes-requested');
  }
  const given = record(v.parts);
  if (!given) {
    return refuse('PARTS_VERDICT_INVALID', 'parts is an object keyed by part name');
  }
  const names = itemNames(pkg);
  const known = new Set(names);
  for (const name of Object.keys(given)) {
    if (!known.has(name)) {
      return refuse('PARTS_VERDICT_UNKNOWN_PART', `${name} is not a part of this input`);
    }
  }
  const parts: LegacyPartsVerdictRecord['parts'] = {};
  for (const name of names) {
    const entry = record(given[name]);
    if (!entry) {
      return refuse('PARTS_VERDICT_MISSING_PART', `${name} has no entry`);
    }
    const outcome = entry.outcome;
    if (outcome !== 'pending' && outcome !== 'clean' && outcome !== 'flagged') {
      return refuse('PARTS_VERDICT_INVALID', `${name}.outcome is pending, clean or flagged`);
    }
    const note = entry.note === undefined ? '' : entry.note;
    if (typeof note !== 'string' || note.length > PARTS_NOTE_LIMIT) {
      return refuse('PARTS_VERDICT_INVALID', `${name}.note is a string of at most ${PARTS_NOTE_LIMIT} characters`);
    }
    if (outcome === 'flagged' && !note.trim()) {
      return refuse('PARTS_VERDICT_NOTE_REQUIRED', `${name} is flagged and has no note saying what is wrong`);
    }
    const partFlags = Array.isArray(entry.flags) ? entry.flags.map(String) : [];
    const meshInput = record(entry.mesh);
    const hasMesh = pkg.items.some(i => i.name === name && i.mesh);
    if (!hasMesh && entry.mesh !== undefined) {
      return refuse('PARTS_MESH_OUTCOME_UNAVAILABLE', `${name}: no mesh; required no mesh outcome`);
    }
    let mesh: { outcome: PartOutcome; note: string; flags: string[] } | undefined;
    if (hasMesh) {
      if (!meshInput || !['pending', 'clean', 'flagged'].includes(String(meshInput.outcome))) {
        return refuse('PARTS_MESH_OUTCOME', `${name}: required mesh outcome pending, clean or flagged`);
      }
      const meshNote = meshInput.note ?? '';
      if (typeof meshNote !== 'string' || meshNote.length > PARTS_NOTE_LIMIT) {
        return refuse('PARTS_MESH_OUTCOME', `${name}: required mesh note up to ${PARTS_NOTE_LIMIT} characters`);
      }
      if (meshInput.outcome === 'flagged' && !meshNote.trim()) {
        return refuse('PARTS_VERDICT_NOTE_REQUIRED', `${name}.mesh is flagged and has no note`);
      }
      const meshFlags = Array.isArray(meshInput.flags) ? meshInput.flags.map(String) : [];
      mesh = { outcome: meshInput.outcome as PartOutcome, note: meshNote, flags: meshFlags };
    }
    parts[name] = { ...(mesh ? { mesh } : {}), outcome, note, flags: partFlags };
  }
  const outcomes = Object.values(parts).flatMap(p => (p.mesh ? [p.outcome, p.mesh.outcome] : [p.outcome]));
  if (status === 'approved' && outcomes.some(o => o !== 'clean')) {
    return refuse('PARTS_VERDICT_NOT_CLEAN', 'approved needs every part clean');
  }
  if (status === 'changes-requested' && !outcomes.includes('flagged')) {
    return refuse('PARTS_VERDICT_NOTHING_FLAGGED', 'changes-requested needs at least one flagged part');
  }
  const rawComments = v.schema === 'rig-review-parts-verdict/1' ? [] : (v.comments ?? []);
  if (!Array.isArray(rawComments) || rawComments.length > 1000) {
    return refuse('PARTS_COMMENT_LIMIT', 'comments must be an array of at most 1000 entries');
  }
  const ids = new Set<string>();
  const issues: PartsIssue[] = [];
  const legacyComments: import('./parts-comment.ts').PartsComment[] = [];
  for (const raw of rawComments as unknown[]) {
    const c = await validateStoredPartsComment(pkg, raw, true);
    if (ids.has(c.id)) {
      return refuse('PARTS_COMMENT_DUPLICATE', 'duplicate comment id');
    }
    ids.add(c.id);
    issues.push(c);
    const primary = c.parts[0]!;
    const { mode: _mode, ...restView } = c.view;
    legacyComments.push({
      schema: 'rig-review-parts-comment/1',
      id: c.id,
      part: primary.name,
      imageHash: primary.imageHash,
      sourceHash: c.sourceHash,
      summary: c.summary,
      imageRegion: c.imageRegion!,
      rigRegion: c.rigRegion,
      crop: { ...c.crop, png: c.crop.png ?? '' },
      nativeCrop: c.nativeCrop!,
      view: restView,
    });
  }
  const commentedParts = new Set(issues.flatMap(i => i.parts.map(p => p.name)));
  const flaggedParts: { name: string; note: string }[] = [];
  for (const name of names) {
    const p = parts[name]!;
    const pf = p.outcome === 'flagged';
    const mf = p.mesh?.outcome === 'flagged';
    if ((pf || mf) && !commentedParts.has(name)) {
      flaggedParts.push({
        name,
        note: [pf ? p.note.trim() : '', mf ? p.mesh!.note.trim() : ''].filter(Boolean).join(' / '),
      });
    }
  }
  const legacyRecord: LegacyPartsVerdictRecord = {
    schema: v.schema as LegacyVerdictSchema,
    mode: pkg.mode,
    tool: { name: '@rig-c/review', version },
    source: verdictSource(pkg),
    status,
    parts,
    ...(v.schema === 'rig-review-parts-verdict/1' ? {} : { comments: legacyComments }),
    issues,
    updatedAt: date.toISOString(),
    ...(by ? { by } : {}),
  };
  if (flaggedParts.length > 0 || status === 'pending' || (status === 'approved') !== (issues.length === 0)) {
    const legacy: LegacyPartsVerdictView = {
      schema: v.schema as LegacyVerdictSchema,
      status,
      readOnly: true,
      code: 'PARTS_VERDICT_LEGACY_FORMAT',
      flaggedCount: flaggedParts.length,
      flaggedParts,
      issues,
      ...(by ? { by } : {}),
    };
    return { verdict: null, legacy, legacyRecord };
  }
  const verdict: PartsVerdict = {
    schema: PARTS_VERDICT_SCHEMA,
    mode: pkg.mode,
    tool: { name: '@rig-c/review', version },
    source: verdictSource(pkg),
    status,
    issues,
    updatedAt: date.toISOString(),
    ...(by ? { by } : {}),
  };
  return { verdict, legacy: null, legacyRecord };
}
