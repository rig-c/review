import {expect, test} from 'bun:test';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import ts from 'typescript-api';
import * as source from '../src/job-source.ts';
import * as front from '../src/job-front.ts';
import * as contract from '../src/job-contract.ts';

// Frozen before extraction. Overload declarations contribute one public name.
const surfaces = [
  {entry: 'job-source.ts', runtime: source,
    values: [
      'assertJobRoot', 'assertJobSourceCurrent', 'assertRetainedSnapshotIntact',
      'assertRetainedSnapshotLayout', 'assertStoredCheckpointEvidence', 'captureJobRoot', 'cloneRetainedFile',
      'isRetainedRecordSource', 'jobSnapshotHash', 'loadRetainedJobReview', 'loadRetainedRecordRig',
      'parseAnsweredDirectionFeedbackReferences', 'parseJobPartsIdentity', 'planTextMetadata',
      'prepareJobRecordSource', 'prepareJobSource', 'projectRetainedPlanText', 'readJobEditMesh',
      'readJobEditModel', 'readPreviousDraftBytes', 'removeOwnedJobSnapshot', 'retainedRecordPainting',
      'retainedRigDraftVerdict', 'verifyJobRecordSourceFresh',
    ],
    types: [
      'JobPublicationReader', 'JobPublishedContext', 'JobRetainedRecordSource', 'JobRetainedSource',
      'JobRetainedSourceV3', 'JobRootIdentity',
    ],
  },
  {entry: 'job-front.ts', runtime: front,
    values: [
      'assertJobHostCompatible', 'createJobFront', 'createJobRequestContext', 'installJobWriterBinding',
      'jobHostIdentity', 'jobWindowResources', 'retainedPublicationRoutes', 'startJobHost',
    ],
    types: [
      'JobHostAttachFailure', 'JobHostAttachField', 'JobHostListenerIncarnation', 'JobHostOptions',
      'JobHostRecord', 'JobHostReuseBinding', 'JobHostReuseExpectation', 'JobOwnerHost',
    ],
  },
  {entry: 'job-contract.ts', runtime: contract,
    values: [
      'JOB_ACT_SCHEMA', 'JOB_API_SCHEMA', 'JOB_API_V3_SCHEMA', 'JOB_CAPABILITIES', 'JOB_CAPABILITIES_V3',
      'JOB_CHEST_LANDMARKS_ACT_SCHEMA', 'JOB_COMMENTS_ACT_SCHEMA', 'JOB_COMMENT_CONTEXT_ACT_SCHEMA',
      'JOB_COMMENT_ONLY_ACT_SCHEMA', 'JOB_CONSUMER_AUTH_MODE', 'JOB_ENABLED_ACT_KINDS', 'JOB_ERROR_CODES',
      'JOB_MESH_EDITS_ACT_SCHEMA', 'JOB_PANEL_COMPOSITION_SCHEMA', 'JOB_PARTS_ENUMERATOR_RANGE',
      'JOB_PARTS_VERDICT_ACT_SCHEMA', 'JOB_PLAN_BOUND_SIGNOFF_STAGES', 'JOB_PLAN_TEXT_FIELDS',
      'JOB_PLAN_TEXT_SCHEMA', 'JOB_PLAN_TEXT_UNAVAILABLE', 'JOB_PREVIOUS_BUILD_SCHEMA',
      'JOB_PREVIOUS_DRAFT_SCHEMA', 'JOB_PUBLICATION_MODES', 'JOB_RECORD_ACT_KINDS', 'JOB_RECORD_ACT_SCHEMA',
      'JOB_RECORD_INSTANCE_SCHEMA', 'JOB_RECORD_READER_ID', 'JOB_RECORD_SIGNOFF_STAGES',
      'JOB_RECORD_SOURCE_SCHEMA', 'JOB_RESERVED_ACT_KINDS', 'JOB_RIG_REVIEW_ACT_SCHEMA', 'PANEL_COMPONENTS',
      'PARTS_COMMENTS_VERDICT_SCHEMA', 'REVIEW_COMMENTS_COMPARE_SESSION_SCHEMA',
      'REVIEW_COMMENTS_SESSION_SCHEMA', 'jobActDeliveryLimit', 'jobCaptureBodyLimit', 'jobRawActMediaType',
      'jobResponseBodyLimit', 'jobStillByteLimit', 'maxSourceFiles', 'parseJobPlanTextProjection',
      'parsePanelComposition', 'planGroundsExceedLimit',
    ],
    types: [
      'ActV3', 'AgentRequestV3', 'ApiResponseV3', 'CheckpointEvidencePacketResult', 'CloseRequestV3',
      'CompareCommentsSession', 'DisplayPublicationV3', 'EventV3', 'FetchActRequestV3', 'JobAct', 'JobActId',
      'JobActKind', 'JobActSources', 'JobActV3', 'JobActValues', 'JobAgentRequest', 'JobAgentRequestV3',
      'JobAnsweredDirectionFeedback', 'JobAnsweredDirectionFeedbackReference', 'JobApiResponse',
      'JobApiResponseV3', 'JobApiSchema', 'JobAskId', 'JobCapabilities', 'JobCapabilitiesV3',
      'JobCheckpointEvidence', 'JobCheckpointTable', 'JobChestLandmarkEdit', 'JobChestLandmarkValue',
      'JobChestLandmarksAct', 'JobCloseRequest', 'JobCloseRequestV3', 'JobComment', 'JobCommentAnchor',
      'JobCommentCarrier', 'JobCommentContext', 'JobCommentFeedbackAnchor', 'JobCommentImageAnchor',
      'JobCommentOnlyAct', 'JobCommentPartsAnchor', 'JobCommentUISubmission', 'JobCommentsAct',
      'JobCommentsActValues', 'JobConsumerGrant', 'JobContextComment', 'JobContextCommentsAct', 'JobCursor',
      'JobDisplayAcknowledgment', 'JobDisplayPublication', 'JobDisplayPublicationV3', 'JobDisplayReceipt',
      'JobEnabledActKind', 'JobErrorCode', 'JobEvent', 'JobEventV3', 'JobFailure', 'JobFetchActRequest',
      'JobFetchActRequestV3', 'JobFileIdentity', 'JobHostPorts', 'JobHumanAuthority', 'JobId',
      'JobImageReviewValue', 'JobInterviewDiagnostic', 'JobInterviewDiagnostics', 'JobInterviewJson',
      'JobInterviewRecord', 'JobLegacyAct', 'JobLegacyPartsVerdictValue', 'JobMeshEdit', 'JobMeshEditValue',
      'JobMeshEditsAct', 'JobModelReviewValue', 'JobModelSourceBinding', 'JobNextRequest', 'JobNextRequestV3',
      'JobNextValue', 'JobNextValueV3', 'JobOptionContext', 'JobOptionSource', 'JobPanelComposition',
      'JobPartImagePath', 'JobPartOutcome', 'JobPartsEnumerator', 'JobPartsFileReference', 'JobPartsIdentity',
      'JobPartsManifestPath', 'JobPartsRole', 'JobPartsVerdictAct', 'JobPendingAsk', 'JobPendingAskV3',
      'JobPlanContext', 'JobPlanIdentity', 'JobPlanSource', 'JobPlanStepIdentity', 'JobPlanTextField',
      'JobPlanTextProjection', 'JobPlanTextStep', 'JobPreviousBuild', 'JobPreviousDraft', 'JobProgressLineV3',
      'JobProgressRequestV3', 'JobProgressV3', 'JobProgressValueV3', 'JobProjectRecord', 'JobPublication',
      'JobPublicationId', 'JobPublicationMode', 'JobPublicationV3', 'JobPublishRequest',
      'JobPublishRequestV3', 'JobPublishResultV3', 'JobPublishedChestLandmark', 'JobRecordAct',
      'JobRecordActKind', 'JobRecordCheckpointSubject', 'JobRecordContextBase', 'JobRecordFreeze',
      'JobRecordHostHooks', 'JobRecordOptionResult', 'JobRecordPartsIdentity', 'JobRecordPicksSubject',
      'JobRecordPlanResult', 'JobRecordPlanSubject', 'JobRecordPublicationReader',
      'JobRecordPublishedContext', 'JobRecordReaderInput', 'JobRecordReopenSubject', 'JobRecordReopenValue',
      'JobRecordResult', 'JobRecordSignoffStage', 'JobRecordSignoffSubject', 'JobRecordSignoffValue',
      'JobRecordSource', 'JobRecordSourceBase', 'JobRecordSubject', 'JobRecordUIActValues',
      'JobRecordUISubmission', 'JobReservedActKind', 'JobResponseValues', 'JobResponseValuesV3', 'JobResult',
      'JobReviewStage', 'JobReviewerBinding', 'JobRigCapture', 'JobRigReviewAct', 'JobRigStill',
      'JobSelector', 'JobSha256', 'JobSourceBinding', 'JobSourceV3', 'JobStatus', 'JobStatusV3', 'JobSubject',
      'JobUIActValues', 'JobUISubmission', 'JobUISubmissionV3', 'JobVerdict', 'NextRequestV3', 'NextValueV3',
      'OptionContext', 'OptionSource', 'PackageResultV3', 'PanelComponent', 'PanelSlot',
      'PartsCommentsVerdict', 'PartsVerdictValue', 'PendingAskV3', 'PlanContext', 'PlanSource',
      'ProjectRecord', 'PublicationV3', 'PublishRequestV3', 'PublishResultV3', 'ReaderValue', 'RecordAct',
      'RecordActKind', 'RecordCheckpointSubject', 'RecordContextBase', 'RecordFreeze', 'RecordHostHooks',
      'RecordOptionResult', 'RecordOptionSetBinding', 'RecordOptionSetRef', 'RecordPartsIdentity',
      'RecordPicksSubject', 'RecordPlanResult', 'RecordPlanSubject', 'RecordPublicationReader',
      'RecordPublishedContext', 'RecordReaderInput', 'RecordReopenSubject', 'RecordReopenValue',
      'RecordResult', 'RecordSignoffStage', 'RecordSignoffSubject', 'RecordSignoffValue', 'RecordSource',
      'RecordSourceBase', 'RecordSubject', 'RecordUIAct', 'RecordUIActValues', 'RecordUISubmission',
      'ResponseValuesV3', 'ReviewCommentsSession', 'SourceV3', 'StatusV3', 'UISubmissionV3',
    ],
  },
];

const dir = resolve(import.meta.dir, '../src');
function parse(file: string) {
  return ts.createSourceFile(file, readFileSync(join(dir, file), 'utf8'), ts.ScriptTarget.Latest);
}

for (const {entry, runtime, values, types} of surfaces) {
  test(entry + ' preserves explicit runtime and type exports', () => {
    const actual = {values: [] as string[], types: [] as string[]};
    for (const node of parse(entry).statements) {
      if (!ts.isExportDeclaration(node) || !node.moduleSpecifier || !node.exportClause ||
          !ts.isNamedExports(node.exportClause)) throw new Error('Expected named re-exports in ' + entry);
      for (const item of node.exportClause.elements) {
        actual[node.isTypeOnly || item.isTypeOnly ? 'types' : 'values'].push(item.name.text);
      }
    }
    expect(actual.values.sort()).toEqual(values);
    expect(actual.types.sort()).toEqual(types);
    expect(Object.keys(runtime).sort()).toEqual(values);
  });
}

test('all three job module families form a reachable DAG including type imports', () => {
  const files = readdirSync(dir).filter(name => /^job-(source|front|contract)(-.*)?\.ts$/.test(name));
  const reached = new Set<string>();
  const active = new Set<string>();
  let edges = 0;
  function visit(file: string) {
    if (active.has(file)) throw new Error([...active, file].join(' -> '));
    if (reached.has(file)) return;
    active.add(file);
    const children = new Set<string>();
    function inspect(node: ts.Node) {
      if (node.kind === ts.SyntaxKind.AnyKeyword) throw new Error('Unexpected any in ' + file);
      const path = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
        : ts.isExternalModuleReference(node) ? node.expression
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0]
        : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined;
      if (path && ts.isStringLiteralLike(path) && path.text.startsWith('.')) {
        const target = relative(dir, resolve(dir, path.text)).replace(/\.[jt]s$/, '') + '.ts';
        if (files.includes(target)) children.add(target);
      }
      ts.forEachChild(node, inspect);
    }
    inspect(parse(file));
    edges += children.size;
    for (const child of children) visit(child);
    active.delete(file);
    reached.add(file);
  }
  for (const {entry} of surfaces) visit(entry);
  expect([...reached].sort()).toEqual(files.sort());
  console.log('Job modules', reached.size, 'edges', edges);
});
