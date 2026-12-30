import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * #686: a copy ratchet for docs/SCREENS.md §4. Each row counts one known screen-level copy of shared UI.
 * Every ceiling equals its row's current count (#704): a count above the ceiling fails as SCREEN_COPY_ROSE,
 * and a count below it fails as SCREEN_COPY_CEILING_STALE, so the PR that removes copies also lowers the
 * ceiling to the new count and copies cannot grow back into the slack. At 0 this makes "zero hits for the
 * copies it replaces" a machine gate instead of a PR-body claim.
 */

/** Source files keyed by repository-relative path with forward slashes, e.g. `web/compare.ts`. */
export type Sources = ReadonlyMap<string, string>;

export interface PatternMatcher {
  /** Global regular expression; every match is one hit. */
  pattern: RegExp;
  /** Limit to these paths; default is every scanned file. */
  files?: readonly string[];
  paths?: RegExp;
  /** Skip these paths (the shared module that owns the original). */
  except?: readonly string[];
  /** Count only inside CSS rules whose selector matches this expression. */
  cssSelector?: RegExp;
  /** One planted hit (for the mutant test): text appended to `plantIn` in a test tree. */
  plant: string;
  plantIn: string;
  /** The mutant adds this retired path to its test tree. */
  plantCreatesFile?: true;
}

export interface CopyRow {
  name: string;
  /** The SCREENS.md §4 step whose PR removes this copy. */
  step: string;
  ceiling: number;
  /** Pin identities as well as counts; a replacement at the same count also refuses. */
  exactSet?: {
    paths: RegExp;
    pattern?: RegExp;
    expected: readonly string[];
    plantIn: string;
    plant: string;
  };
  /** Count = number of these paths that exist. */
  files?: readonly string[];
  /** Count = number of scanned paths matching this expression that exist (for "any other file" rows). */
  fileGlob?: {pattern: RegExp; except: readonly string[]};
  /** Count = sum of matches. */
  matchers?: readonly PatternMatcher[];
}

const SCAN_DIRS = ['web', 'src', 'scripts'] as const;
const SCAN_EXT = /\.(?:ts|html|css)$/u;

const compareCameraStack = [
  // Functions web/viewport-controller.ts already defines, redefined in compare.ts.
  'activateCamera', 'alignCameras', 'availableCamera', 'cameraAction', 'fitActiveCamera', 'numericView',
  'panCamera', 'paneFrame', 'renderCameraControls', 'renderNumericView', 'setCameraSync', 'updateCamera', 'zoomCamera',
  // Defined in web/rig-viewport-provider.ts for the shared viewport.
  'referenceFit',
] as const;

const layoutRow = (layout: string, step: string, ceiling: number): CopyRow => ({
  name: `createViewControls layout ${layout}`, step, ceiling,
  matchers: [
    {pattern: new RegExp(`'${layout}'`, 'gu'), files: ['web/view-controls.ts'], plant: `\nconst planted='${layout}';\n`, plantIn: 'web/view-controls.ts'},
    {pattern: new RegExp(`createViewControls\\(\\{\\s*layout\\s*:\\s*'${layout}'`, 'gu'), except: ['web/view-controls.ts'], plant: `\ncreateViewControls({layout:'${layout}'});\n`, plantIn: 'web/main.ts'},
  ],
});

const identifierRow = (name: string, step: string, ceiling: number, plantIn: string, files?: readonly string[]): CopyRow => ({
  name, step, ceiling,
  matchers: [{pattern: new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'gu'), files, plant: `\n/* ${name} */\n`, plantIn}],
});

export const ROWS: readonly CopyRow[] = [
  {name: 'entry HTML exact set', step: '801', ceiling: 1, exactSet: {
    paths: /^web\/.*\.html$/u, expected: ['web/index.html'],
    plantIn: 'web/planted.html', plant: '<!doctype html>',
  }},
  {name: 'Bun.serve files exact set', step: '801', ceiling: 2, exactSet: {
    paths: /^src\/.*\.ts$/u, pattern: /\bBun\.serve\s*(?:<[^;{}]*>)?\s*\(/gu,
    expected: ['src/server.ts', 'src/job-front-host.ts'],
    plantIn: 'src/planted.ts', plant: 'Bun.serve({});',
  }},
  {name: 'import.meta.main scripts exact set', step: '801', ceiling: 10, exactSet: {
    paths: /^(?:src|web|scripts)\/.*\.ts$/u, pattern: /\bimport\.meta\.main\b/gu,
    expected: ['src/build.ts', 'src/cli.ts', 'src/entry.ts', 'src/job-cli.ts', 'src/open-worker.ts', 'src/open-workspace-worker.ts',
      'scripts/alias_tarball.ts', 'scripts/confirm-alias.ts', 'scripts/check-readme.ts', 'scripts/screen-copies.ts'],
    plantIn: 'scripts/planted.ts', plant: 'if (import.meta.main) {}',
  }},
  {name: 'buildWeb entries exact set', step: '801', ceiling: 1, exactSet: {
    paths: /^src\/build\.ts$/u, pattern: /['"](web\/[^'"]+\.ts)['"]/gu,
    expected: ['web/main.ts'],
    plantIn: 'src/build.ts', plant: "const plantedEntry = 'web/planted.ts';",
  }},
  {name: 'entry HTML web/parts.html', step: '2', ceiling: 0, files: ['web/parts.html']},
  {name: 'entry HTML web/compare.html', step: '3', ceiling: 0, files: ['web/compare.html']},
  {name: 'entry HTML web/interview.html', step: '4', ceiling: 0, files: ['web/interview.html']},
  {name: 'entry HTML web/owner-workspace.html', step: '6', ceiling: 0, files: ['web/owner-workspace.html']},
  {name: 'entry HTML files besides web/index.html', step: '2-6', ceiling: 0, fileGlob: {pattern: /^web\/[^/]+\.html$/u, except: ['web/index.html']}},
  {name: 'inline HTML document in job front modules', step: '5', ceiling: 0, matchers: [
    {pattern: /<!doctype html/giu, paths: /^src\/job-front(?:-.*)?\.ts$/u, plant: "\nconst planted = '<!doctype html>';\n", plantIn: 'src/job-front-routes.ts'},
  ]},
  layoutRow('legacyPartsStep2', '2', 0),
  identifierRow('legacyPartsStep2', '5', 0, 'web/workspace-ui.ts', ['web/workspace-ui.ts']),
  identifierRow('legacyInterviewStep4', '5', 0, 'web/workspace-ui.ts', ['web/workspace-ui.ts']),
  {name: 'legacy interview pathname in web/main.ts', step: '5', ceiling: 0, matchers: [
    {pattern: /\/stage-interview\.html/gu, files: ['web/main.ts'], plant: "\nlocation.pathname.endsWith('/stage-interview.html');\n", plantIn: 'web/main.ts'},
  ]},
  {name: 'legacy parts build modes in src/build.ts', step: '5', ceiling: 0, matchers: [
    {pattern: /['"]stage-parts['"]|(?:mode:[^\n]+?\||buildWeb\(\s*)['"]parts['"]/gu, files: ['src/build.ts'], plant: "\nbuildWeb('parts');\n", plantIn: 'src/build.ts'},
  ]},
  layoutRow('legacyCompareStep3', '3', 0),
  layoutRow('legacyCompiled' + 'JobStep5', '5', 0),
  {name: 'compare camera stack definitions in web/compare.ts', step: '3', ceiling: 0, matchers: [
    {pattern: new RegExp(`^[\\t ]*function\\s+(?:${compareCameraStack.join('|')})\\s*\\(`, 'gmu'), files: ['web/compare.ts'], plant: '\nfunction zoomCamera(): void {}\n', plantIn: 'web/compare.ts', plantCreatesFile: true},
  ]},
  identifierRow('legacyCompareLayerControlsMarkup', '3', 0, 'web/main.ts'),
  {name: 'compare static inspector tab strip in web/compare-markup.ts', step: '3', ceiling: 0, matchers: [
    {pattern: /role="tablist"/gu, files: ['web/compare-markup.ts'], plant: '\n<div role="tablist"></div>\n', plantIn: 'web/compare-markup.ts', plantCreatesFile: true},
  ]},
  {name: 'compare static status footer in web/compare-markup.ts', step: '3', ceiling: 0, matchers: [
    {pattern: /<footer\b/gu, files: ['web/compare-markup.ts'], plant: '\n<footer></footer>\n', plantIn: 'web/compare-markup.ts', plantCreatesFile: true},
  ]},
  {name: 'per-screen CSS web/parts.css', step: '2', ceiling: 0, files: ['web/parts.css']},
  {name: 'per-screen CSS web/compare.css', step: '3', ceiling: 0, files: ['web/compare.css']},
  {name: 'per-screen CSS web/interview.css', step: '4', ceiling: 0, files: ['web/interview.css']},
  {name: 'per-screen CSS web/owner-workspace.css', step: '6', ceiling: 0, files: ['web/owner-workspace.css']},
  {name: 'CSS files besides web/styles.css', step: '2-6', ceiling: 0, fileGlob: {pattern: /^web\/[^/]+\.css$/u, except: ['web/styles.css']}},
  {name: 'job fixed row grid-template-rows:250px in .job-inspection', step: '5', ceiling: 0, matchers: [
    {pattern: /grid-template-rows\s*:\s*250px\b/gu, files: ['web/styles.css'], cssSelector: /\.job-inspection\b/u, plant: '\n.job-window .job-inspection{grid-template-rows:250px}\n', plantIn: 'web/styles.css'},
  ]},
  {name: 'job parts and plan fixed columns in web/styles.css', step: '5', ceiling: 0, matchers: [
    {pattern: /grid-template-columns\s*:/gu, files: ['web/styles.css'], cssSelector: /\.job-inspection\[data-job-(?:parts|plan)-workspace\]/u, plant: '\n.job-window .job-inspection[data-job-plan-workspace]{grid-template-columns:1fr 1fr}\n', plantIn: 'web/styles.css'},
  ]},
  {name: 'job inline layer toggles (layerShortcuts loop)', step: '5', ceiling: 0, matchers: [
    {pattern: /for\s*\(\s*const\s+\w+\s+of\s+layerShortcuts\s*\)/gu, except: ['web/view-controls.ts'], plant: '\nfor (const item of layerShortcuts) {}\n', plantIn: 'web/job-session-mount.ts'},
  ]},
  {name: 'background select builders outside web/parts-render.ts', step: '2/5', ceiling: 0, matchers: [
    // Catch a second background select builder in the live job mount.
    {pattern: /Object\.keys\(\s*SENTINELS\s*\)/gu, except: ['web/parts-render.ts'], plant: '\nconst planted = Object.keys(SENTINELS);\n', plantIn: 'web/job-session-mount.ts'},
    // parts.ts builds its select from a hand-written value/label list.
    {pattern: /\[\s*'magenta'\s*,\s*'Magenta'\s*\]/gu, except: ['web/parts-render.ts'], plant: "\nconst planted = [['magenta', 'Magenta']];\n", plantIn: 'web/main.ts'},
  ]},
  identifierRow('mountPartsMarkup', '2', 0, 'web/main.ts'),
  identifierRow('PartsWorkspaceSlots', '2', 0, 'web/main.ts'),
  identifierRow('pv-layout', '2', 0, 'web/main.ts'),
];

export function readSources(root: string): Map<string, string> {
  const sources = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && SCAN_EXT.test(entry.name)) sources.set(relative(root, path).split('\\').join('/'), readFileSync(path, 'utf8'));
    }
  };
  for (const dir of SCAN_DIRS) if (existsSync(join(root, dir))) walk(join(root, dir));
  return sources;
}

function countMatches(text: string, matcher: PatternMatcher): number {
  if (!matcher.cssSelector) return [...text.matchAll(matcher.pattern)].length;
  // Innermost rules only: a selector never holds a brace, so `@media(...){` stays outside the capture.
  let hits = 0;
  for (const rule of text.matchAll(/([^{}]*)\{([^{}]*)\}/gu)) {
    if (matcher.cssSelector.test(rule[1]!)) hits += [...rule[2]!.matchAll(matcher.pattern)].length;
  }
  return hits;
}

function exactEntries(row: CopyRow, sources: Sources): string[] {
  const entries = new Set<string>();
  const set = row.exactSet!;
  for (const [path, text] of sources) {
    if (!set.paths.test(path)) continue;
    if (!set.pattern) entries.add(path);
    else for (const match of text.matchAll(set.pattern)) entries.add(match[1] ?? path);
  }
  return [...entries].sort();
}

export function countRow(row: CopyRow, sources: Sources): number {
  if (row.exactSet) return exactEntries(row, sources).length;
  let count = 0;
  for (const file of row.files ?? []) if (sources.has(file)) count++;
  if (row.fileGlob) for (const path of sources.keys()) if (row.fileGlob.pattern.test(path) && !row.fileGlob.except.includes(path)) count++;
  for (const matcher of row.matchers ?? []) {
    for (const [path, text] of sources) {
      if (path.startsWith('scripts/')) continue;
      if (matcher.paths && !matcher.paths.test(path)) continue;
      if (matcher.files && !matcher.files.includes(path)) continue;
      if (matcher.except?.includes(path)) continue;
      count += countMatches(text, matcher);
    }
  }
  return count;
}

export interface RowResult {row: CopyRow; current: number; failure: string | null}

export function checkScreenCopies(sources: Sources, rows: readonly CopyRow[] = ROWS): RowResult[] {
  return rows.map(row => {
    const current = countRow(row, sources);
    const actual = row.exactSet ? exactEntries(row, sources) : null;
    const expected = row.exactSet ? [...row.exactSet.expected].sort() : null;
    const failure = actual && JSON.stringify(actual) !== JSON.stringify(expected)
      ? `SCREEN_ENTRY_SET_CHANGED: ${row.name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      : current > row.ceiling
      ? `SCREEN_COPY_ROSE: ${row.name}: ${current} > ceiling ${row.ceiling} (step ${row.step})`
      : current < row.ceiling
        ? `SCREEN_COPY_CEILING_STALE: ${row.name}: ${current} hits, lower its ceiling from ${row.ceiling} to ${current} (step ${row.step})`
        : null;
    return {row, current, failure};
  });
}

export function formatTable(results: readonly RowResult[]): string {
  const lines = ['| Pattern | Step | Ceiling | Current |', '| --- | --- | ---: | ---: |'];
  for (const {row, current} of results) lines.push(`| ${row.name} | ${row.step} | ${row.ceiling} | ${current} |`);
  return lines.join('\n');
}

if (import.meta.main) {
  const root = process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url));
  const results = checkScreenCopies(readSources(root));
  console.log(formatTable(results));
  const failures = results.flatMap(result => result.failure ? [result.failure] : []);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else console.log(`SCREEN_COPIES_OK: ${results.length} rows at their ceiling`);
}
