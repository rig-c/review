import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript-api';
import * as api from '../src/job-api.ts';
import type * as contract from '../src/job-contract.ts';

type Same<A, B> = [A, B] extends [B, A] ? true : false;
type AssertAll<T extends true[]> = T;
export type JobApiContracts = AssertAll<[
  Same<api.JobInterviewJson, contract.JobInterviewJson>,
  Same<api.JobInterviewRecord, contract.JobInterviewRecord>,
  Same<api.JobInterviewDiagnostic, contract.JobInterviewDiagnostic>,
  Same<api.JobInterviewDiagnostics, contract.JobInterviewDiagnostics>,
  Same<api.JobInterviewDiagnostics | null | undefined, ReturnType<typeof api.parseJobInterviewDiagnostics>>,
  Same<api.RecordSourceDigestInput, Parameters<typeof api.serializeRecordSourceDigestPayload>[0]>,
  Same<api.RecordSourceDigestInput, Parameters<typeof api.recordSourceDigest>[0]>,
]>;

const runtimeExports = [
  'assertEqualRecordContexts', 'assertJobApiSchema', 'buildRecordSource', 'chestLandmarkIdentity',
  'commentsObject', 'commitFields', 'createJobHostPorts', 'exactObject', 'isRecordSource',
  'isRigDraftVerdictSource', 'jobApiSchemaForMode', 'jobBody', 'jobBodyLimit', 'jobFailure',
  'jobHash', 'jobId', 'jobInteger', 'jobObject', 'jobPartsEnumeratorVersion', 'jobPath',
  'jobSha', 'jobText', 'jobWaitLimitMs', 'meshEditDigest', 'observeJobBody', 'optionSetRefs',
  'parseChestLandmarkEdits', 'parseChestLandmarksAct', 'parseCommentOnlyAct', 'parseCommentOnlyValue',
  'parseComments', 'parseCommentsAct', 'parseContextCommentsAct', 'parseFileRow',
  'parseJobInterviewDiagnostics', 'parseJobRequest', 'parseJobSelector', 'parseJobSubject',
  'parseMeshEdits', 'parseMeshEditsAct', 'parseProjectRecord', 'parsePublishResultV3',
  'parsePublishedChestLandmarks', 'parseRecordAct', 'parseRecordFreeze', 'parseRecordPartsIdentity',
  'parseRecordPublishedContext', 'parseRecordResult', 'parseRecordSource', 'parseRecordSubject',
  'recordActSource', 'recordInstanceKey', 'recordSourceDigest', 'requestDigest', 'sameCapability',
  'serializeRecordSourceDigestPayload', 'stripPackageResultKind', 'validateRecordAskSubject',
].sort();

test('#1438 job-api preserves its runtime exports', () => {
  expect(Object.keys(api).sort()).toEqual(runtimeExports);
});

const dir = join(import.meta.dir, '../src');
const entry = 'job-api.ts';

function sourceFile(file: string) {
  return ts.createSourceFile(file, readFileSync(join(dir, file), 'utf8'), ts.ScriptTarget.Latest);
}

test('#1438 job-api explicitly re-exports exactly the original values and types', () => {
  const values: string[] = [];
  const types: string[] = [];
  const barrel = sourceFile(entry);
  for (const statement of barrel.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier ||
        !statement.exportClause || !ts.isNamedExports(statement.exportClause)) {
      throw new Error('Expected a named re-export in job-api.ts: ' + statement.getText(barrel));
    }
    for (const spec of statement.exportClause.elements) {
      const names = statement.isTypeOnly || spec.isTypeOnly ? types : values;
      names.push(spec.name.text);
    }
  }
  expect(values.sort()).toEqual(runtimeExports);
  expect(types.sort()).toEqual([
    'JobInterviewDiagnostic', 'JobInterviewDiagnostics', 'JobInterviewJson', 'JobInterviewRecord',
    'RecordSourceDigestInput',
  ]);
});

test('#1438 job-api imports and re-exports form a DAG including type edges', () => {
  const files = readdirSync(dir).filter(file => file === entry || /^job-api-.*\.ts$/.test(file));
  const graph = new Map(files.map(file => [file, new Set<string>()]));
  for (const [file, edges] of graph) {
    function visit(node: ts.Node) {
      if (node.kind === ts.SyntaxKind.AnyKeyword) throw new Error('Unexpected any in ' + file);
      let spec: ts.Node | undefined;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal;
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) spec = node.arguments[0];
      if (ts.isExternalModuleReference(node)) spec = node.expression;
      if (spec && ts.isStringLiteralLike(spec) && spec.text.startsWith('.')) {
        const target = relative(dir, resolve(dir, spec.text)).replace(/\.(js|ts)$/, '') + '.ts';
        if (graph.has(target)) edges.add(target);
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile(file));
  }

  const complete = new Set<string>();
  function walk(file: string, path: string[]) {
    if (complete.has(file)) return;
    if (path.includes(file)) throw new Error([...path, file].join(' -> '));
    for (const next of graph.get(file)!) walk(next, [...path, file]);
    complete.add(file);
  }
  walk(entry, []);
  expect([...complete].sort()).toEqual(files.sort());
  console.log('Job API modules:', complete.size, 'edges:', [...graph.values()].reduce((n, edges) => n + edges.size, 0));
});
