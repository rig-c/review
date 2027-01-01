import {controllerSource} from './helpers/rig-controller-source.ts';
import {readFileSync} from 'node:fs';
import ts from 'typescript-api';
import {setSourceAttribute, setSourceText, sourceTextContent, t} from '../web/i18n.ts';
import {bindRigAct,mountRigActControls,mountRigInspector} from '../web/inspector-blocks.ts';
import {jobSubmissionRefusal} from '../web/job-session.ts';
import {rigHost} from '../web/rig-host.ts';
import {hideProposalFields,setStageCommentCount} from '../web/stage-comments.ts';
import {mountCommunicationDock} from '../web/workspace-ui.ts';
import type {recordScreenDom} from './helpers/job-record-screen-fixture.ts';
import {rigActBindingSource} from './helpers/rig-act-binding.ts';

// Use the same source seam as act-bar-answers.test.ts, spanning the shared record
// comment-act and act-bar renderers. The surrounding viewport has no role here.
const main = ts.createSourceFile('main.ts', readFileSync(new URL('../web/main.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const mount = main.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'mountRigScreen')!;
const feedback = ts.createSourceFile('feedback-screen.ts',controllerSource('feedback-screen'),ts.ScriptTarget.Latest,true);
const record = ts.createSourceFile('record-screen.ts',controllerSource('record-screen'),ts.ScriptTarget.Latest,true);
const renderers = ['message', 'commentHost', 'sentAloneRows', 'isSentAlone', 'markSentAlone', 'unsentComments',
  'renderDraftState', 'renderRecordForms'];
const snippets = renderers.map(name => {
  const renderer = [...mount.body!.statements,...feedback.statements,...record.statements].find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!renderer) throw new Error(`Missing production renderer: ${name}`);
  return renderer.getText();
});
for (const varName of ['commentBinding', 'hasUnsentComments', 'hasUnsentContent']) {
  const variable = feedback.statements.find(node => ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(({name}) => ts.isIdentifier(name) && name.text === varName));
  if (!variable) throw new Error(`Missing production binding: ${varName}`);
  snippets.push(variable.getText(feedback));
}
const sendCommentsClick = feedback.statements.find(node => ts.isExpressionStatement(node) && node.getText(feedback).startsWith('sendComments.onclick='));
if (!sendCommentsClick) throw new Error('Missing production sendComments.onclick');
snippets.push(sendCommentsClick.getText(feedback));
snippets.push(rigActBindingSource(feedback.text));
const startRecord = record.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'startRecord')!;
const attachment = startRecord.body!.statements.find(node => ts.isIfStatement(node) && node.getText(record).includes('host!.attach('))!;
const dock = mount.body!.statements.find(node => ts.isVariableStatement(node) && node.getText(main).startsWith('const communicationDock='));
if (!dock) throw new Error('Missing production communication dock');
// #1228: the probe hands the production right-panel predicate and state refresh back to the test.
const mountRecord = new Function('env', `with(env) {${new Bun.Transpiler({loader: 'ts'}).transformSync(snippets.join('\n') + '\n' +
  'const screenDom = document;\n' + dock.getText(main) + '\nel("app").append(communicationDock.panel);\n' + attachment.getText(record) +
  '\nprobe.communicationPending = communicationDock.pending;\nprobe.refresh = renderDraftState;')}}`) as (env: object) => void;

type ScreenReadback = {
  row: boolean;
  communication: boolean;
  headline: string;
  status: string;
  statusKind: string;
  form: boolean;
  formStatus: string;
  submitDisabled: HTMLElement['hidden'];
  actions: {id: string; disabled: boolean; opacityOverride: boolean}[];
};

// Add the DOM operations needed by the real act row to the existing record fixture host.
export function mountActDom(dom: Awaited<ReturnType<typeof recordScreenDom>>) {
  const create = dom.document.createElement;
  dom.document.createElement = (tag: string) => {
    const node = create(tag) as HTMLElement;
    const classes = node.classList;
    classes.contains = token => node.className.split(/\s+/).includes(token);
    classes.remove = (...tokens) => {node.className = node.className.split(/\s+/).filter(item => !tokens.includes(item)).join(' ');};
    classes.toggle = (token, force = !classes.contains(token)) => {
      if (force) classes.add(token);
      else classes.remove(token);
      return force;
    };
    node.contains = other => {
      for (let cursor = other as HTMLElement | null; cursor; cursor = cursor.parentElement) if (cursor === node) return true;
      return false;
    };
    const query = node.querySelector.bind(node);
    node.querySelector = ((selector: string) => {
      if (!selector.endsWith(':not(:disabled)')) return query(selector);
      const item = query(selector.slice(0, -':not(:disabled)'.length)) as HTMLFieldSetElement | null;
      return item?.disabled === false ? item : null;
    }) as typeof node.querySelector;
    node.style.removeProperty = name => {Reflect.deleteProperty(node.style, name); return '';};
    node.focus = () => {};
    node.after = (...siblings) => node.parentElement?.append(...siblings);
    return node;
  };
  const node = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, id = ''): HTMLElementTagNameMap[Tag] => {
    const element = dom.document.createElement(tag) as HTMLElementTagNameMap[Tag];
    element.id = id;
    return element;
  };
  const app = node('div');
  const root = node('div'); root.append(app);
  const document = Object.assign(dom.document, {
    getElementById: (id: string) => root.querySelector('#' + id),
    querySelector: (selector: string) => root.querySelector(selector),
    querySelectorAll: (selector: string) => root.querySelectorAll(selector),
  }) as unknown as Document;
  return {root, document, node, app};
}

export function mountRecordAct(dom: ReturnType<typeof mountActDom>, localStore = new Map<string, string>()) {
  const {node, document} = dom;
  const root = document.getElementById('app')!;
  const host = rigHost()!;
  const row = node('div', 'workspace-act-row'), dirty = node('span', 'dirty');
  const actStatus = node('p', 'review-draft-state'), recovery = node('span', 'review-draft-recovery');
  const notice = node('p', 'review-message');
  const inspector = node('div'); inspector.className = 'inspector';
  const heading = node('div'); heading.className = 'inspector-heading';
  const body = node('div'); body.className = 'inspector-body';
  inspector.append(heading, body);
  const dialog = node('div', 'review-dialog'), dialogHeader = node('div'), dialogActions = node('div');
  dialogHeader.className = 'review-dialog-header'; dialogActions.className = 'review-dialog-actions';
  dialogActions.append(notice, actStatus, recovery); dialog.append(dialogHeader, dialogActions);
  const feedback = node('div', 'inspector-feedback');
  root.append(inspector, dialog, feedback, row, dirty, node('p', 'message'), node('p', 'draft-state'), node('div', 'draft-recovery'),
    node('div', 'proposal-panel'), node('div', 'comments-list-host'), node('div', 'inspector-rig'), node('div', 'inspector-playback'));
  const rigInspector = mountRigInspector(document, row, false);
  const rigActControls = mountRigActControls(rigInspector.act, recovery);
  const {askHeadline:headline, rigAsk, sendComments} = rigActControls;
  const el = (id: string) => document.getElementById(id)!;
  const recordComments: {id: string; summary: string}[] = [];
  const probe: {communicationPending?: () => boolean; refresh?: () => void} = {};
  mountRecord({probe, host, managed: false, paired: false, interview: undefined, rigInspector, sendComments, rigAsk, rigActControls, bindRigAct,
    document, el, button: el, select: el, text: (id: string, value: string) => setSourceText(el(id), value),
    mountCommunicationDock, hideProposalFields, setStageCommentCount,
    t, setSourceText, setSourceAttribute, sourceTextContent, jobSubmissionRefusal,
    localStorage: {getItem: (k: string) => localStore.get(k) ?? null, setItem: (k: string, v: string) => {localStore.set(k, v);}},
    rowStoreCache: new Map(), submittedDirectionComments: new Set(), isAnswerCarried: () => false, isSubmittedFeedback: () => false,
    rigActState:{pendingAnswers: [], firstPublicationPrompt: true, recordSaveStateShown:false, jobProgress: null, askSentence: ''},
    restoreRecordComments() {}, checkpointPair: null, syncQuestionImage() {}, syncCheckpointPair() {},
    commitAnswerCarried() {}, recordAnswered: false, commentSending: false, commentSendState: 'idle',
    partsSubject: null, comments: null, recordComments,
    draftStatus: null, dirty: false, saving: false, draftConflict: false, actReadOnly: null, session: null,
    partsOnly: false, readOnly: null, persistence: null, verdictSubmit: null, workspace: null, liveIssueCount: () => 0,
    disposed: false, suspended: false, hostStage: () => null, suspendScreen() {}, resumeScreen() {}, disposeScreen() {} });
  return {
    addComment(summary: string, id = `c-${recordComments.length + 1}`) {
      recordComments.push({id, summary});
      probe.refresh!();
    },
    sendComments: () => sendComments,
    read(): ScreenReadback {
      const forms = root.querySelectorAll('form[data-job-ask]');
      return {row: !row.hidden, communication: probe.communicationPending!(), headline: headline.textContent!,
        status: actStatus.textContent!, statusKind: actStatus.dataset.saveState ?? '',
        form: forms.length > 0, formStatus: notice.textContent ?? '',
        submitDisabled: sendComments.hidden || sendComments.disabled,
        actions: [rigAsk, sendComments].filter(control => !row.hidden && !control.hidden).map(control => ({
          id: control.id, disabled: control.disabled, opacityOverride: control.classList.contains('workspace-act-ask'),
        }))};
    },
    dispose() {rigInspector.actBar.dispose();},
  };
}
