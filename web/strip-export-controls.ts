import type {StripInterval,StripRequest} from '../src/strip.ts';
import {requireFeedbackFrames} from '../src/stage-comment.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'text'|'el'|'button'|'select'|'paired'|'feedbackAnimation'|'errorText'|'data'|'readOnly'|
 'stripBusy'|'pairReview'|'pairData'|'session'|'access'>;

export function bindStripExport(live:Ports){
 const {text,el,button,select,paired,feedbackAnimation,errorText}=live;

function downloadStrip(name: string, content: Blob): void {
  const url = URL.createObjectURL(content), link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stripStatus(value: string, error = false): void { text('strip-status', value); el('strip-status').setAttribute('role', error ? 'alert' : 'status'); }

function updateStripControls(): void {
  if(!paired)el('strip-panel').hidden=!!live.readOnly||!live.data.manifest.references.some(reference=>reference.type==='video');
  el('strip-panel').setAttribute('aria-busy', String(live.stripBusy));
  for (const id of ['strip-scope', ...paired?[]:['strip-reference'], 'strip-format']) select(id).disabled = live.stripBusy;
  button('strip-export').disabled = live.stripBusy || !!live.readOnly; button('strip-export').title = live.readOnly ?? ''; button('strip-export').textContent = live.stripBusy ? 'Generating strip…' : 'Download strip';
}

async function exportStrip(): Promise<void> {
  if (live.stripBusy) return;
  stripStatus('Checking the selected range…');
  try {
    const format = select('strip-format').value, selectedAnimation = live.pairData?.animation??feedbackAnimation();
    if (format !== 'png' && format !== 'json') throw new Error('Select PNG or JSON.');
    if (!selectedAnimation) throw new Error('Explicitly select an animation to export.');
    const intervals: StripInterval[] = [];
    const rows=live.pairReview?live.pairReview.session.feedback.map(feedback=>({feedback,basis:feedback.side})):
     live.session.feedback.map(feedback=>({feedback,basis:'single' as const}));
    if (!rows.length) throw new Error('No feedback ranges to export.');
    for (const {feedback,basis} of rows) {
      const context = feedback.context;
      if (!context || typeof context !== 'object' || Array.isArray(context) || context.animation !== selectedAnimation) throw new Error(live.pairData?
       `Feedback ${feedback.id}: Its animation is missing or differs from the comparison animation. The range was not reassigned to another animation.`:
       `Feedback ${feedback.id}: Its animation is missing or differs from the selected animation. Batch export supports ranges from the same animation only.`);
      intervals.push({ id: feedback.id, feedbackId: feedback.id, basis, ...requireFeedbackFrames(feedback) });
    }
    for (const interval of intervals) if (!Number.isSafeInteger(interval.frameStart) || !Number.isSafeInteger(interval.frameEnd) || interval.frameStart < 0 || interval.frameEnd < interval.frameStart) throw new Error(`${interval.id}: Specify an inclusive range of nonnegative integer frames.`);
    const referenceId = paired?'':select('strip-reference').value;
    const request: StripRequest = { format, sourceHash: live.pairData?.sourceHash??live.data.sourceHash, animation: selectedAnimation, ...(referenceId ? { referenceId } : {}), intervals };
    live.stripBusy = true; updateStripControls(); stripStatus(`${selectedAnimation} · ${intervals.length} ranges · Generating ${format.toUpperCase()}…`);
    const response = await fetch(live.access.route(paired?'/api/compare/strip':'/api/strip'), { method: 'POST', headers: live.access.headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(request) });
    if (!response.ok) {
      const failure: unknown = await response.json().catch(() => null);
      throw new Error(failure && typeof failure === 'object' && 'error' in failure && typeof failure.error === 'string' ? failure.error : `Strip export failed · HTTP ${response.status}`);
    }
    const mime = format === 'png' ? 'image/png' : 'application/json';
    if (!(response.headers.get('content-type') ?? '').toLowerCase().startsWith(mime)) throw new Error('The strip response format does not match the request.');
    downloadStrip(`review-strip.${format}`, await response.blob()); stripStatus(`${selectedAnimation} · ${intervals.length} ranges · Requested ${format.toUpperCase()} download. Review status was not changed.`);
  } catch (error) { stripStatus(errorText(error), true); }
  finally { live.stripBusy = false; updateStripControls(); }
}


 return {exportStrip,stripStatus,updateStripControls};
}
