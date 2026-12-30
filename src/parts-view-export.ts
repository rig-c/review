import { type PartsVerdict, type LegacyPartsVerdictRecord } from './parts-view-verdict.ts';
import { resolvedCropPath } from './comment-crops.ts';

/** Both export forms preserve original text, native and rig coordinates and resolved evidence. */
export function exportPartsVerdict(
  verdict: PartsVerdict | LegacyPartsVerdictRecord,
  format: 'json' | 'issue',
): string {
  const issues = verdict.issues.map(c => {
    const { png: _png, ...crop } = c.crop;
    return {
      ...c,
      crop: { ...crop, path: resolvedCropPath(crop.path) },
      nativeCrop: c.nativeCrop ? { ...c.nativeCrop, path: resolvedCropPath(c.nativeCrop.path) } : null,
    };
  });
  const comments =
    'comments' in verdict && Array.isArray(verdict.comments)
      ? verdict.comments.map(c => {
          const { png: _png, ...crop } = c.crop;
          return {
            ...c,
            crop: { ...crop, path: resolvedCropPath(crop.path) },
            nativeCrop: { ...c.nativeCrop!, path: resolvedCropPath(c.nativeCrop!.path) },
          };
        })
      : undefined;
  if (format === 'json') {
    return (
      JSON.stringify(
        {
          ...verdict,
          issues,
          ...(comments !== undefined ? { comments } : {}),
        },
        null,
        2,
      ) + '\n'
    );
  }
  const commentedParts = new Set(issues.flatMap(i => i.parts.map(p => p.name)));
  const bareFlaggedLines =
    'parts' in verdict && verdict.parts
      ? Object.entries(verdict.parts).flatMap(([name, p]) => {
          const pf = p.outcome === 'flagged';
          const mf = p.mesh?.outcome === 'flagged';
          if ((!pf && !mf) || commentedParts.has(name)) {
            return [];
          }
          const note = [pf ? p.note.trim() : '', mf ? p.mesh!.note.trim() : ''].filter(Boolean).join(' / ');
          return [`\n## ${name}`, note];
        })
      : [];
  return (
    [
      `# Parts review`,
      `Source: ${verdict.source.sha256}`,
      `Status: ${verdict.status}`,
      ...bareFlaggedLines,
      ...issues.flatMap(c => [
        `\n## ${c.parts.map(p => p.name).join(', ')}`,
        `\n### ${c.summary}`,
        `Part: ${c.parts.map(p => `${p.name} · image SHA-256: ${p.imageHash}`).join(', ')}`,
        `Image region: ${JSON.stringify(c.imageRegion)}`,
        `Rig region: ${JSON.stringify(c.rigRegion)}`,
        `Viewport crop: ${c.crop.path} · SHA-256 ${c.crop.sha256}`,
        ...(c.nativeCrop ? [`Native crop: ${c.nativeCrop.path} · SHA-256 ${c.nativeCrop.sha256}`] : []),
        `View: ${JSON.stringify(c.view)}`,
      ]),
    ].join('\n') + '\n'
  );
}

/** Selected JSON keeps the canonical verdict and names the user's handoff selection. */
export function exportPartsCorrection(
  verdict: PartsVerdict | LegacyPartsVerdictRecord,
  correction: ReturnType<typeof import('./correction-handoff.ts').projectPartsDescription>,
): string {
  return (
    JSON.stringify(
      {
        ...verdict,
        correction: {
          path: 'described',
          stage: correction.stage,
          itemId: correction.itemId,
          part: correction.part,
          verbatim: correction.verbatim,
          selectorArgs: correction.on,
          outcome: null,
          ...('imageHash' in correction ? { imageHash: correction.imageHash } : {}),
        },
      },
      null,
      2,
    ) + '\n'
  );
}
