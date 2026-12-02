import type {panelNode} from './view-controls.ts';
import {feedbackTargetNames,type FeedbackCatalog} from '../src/feedback-validation.ts';
import { reportFields, type ReportEvent, type ReportSeeds, type ReportTarget } from '../src/report.ts';

/** Presentation values only. This never derives seconds from frame count or duration. */
export function eventSelection(event: ReportEvent, targetIndex?: number) {
  const target = targetIndex === undefined
    ? event.targets.length === 1 ? event.targets[0]! : null
    : Number.isInteger(targetIndex) ? event.targets[targetIndex] ?? null : null;
  return {
    frames: event.frames ? [...event.frames] as [number, number] : null,
    target: target ? { ...target } : null,
    targets: event.targets.map(value => ({ ...value })),
    exactTimes: event.times ? [...event.times] : [],
    seek: event.seek ? { ...event.seek } : null,
  };
}

/** A chosen sample is one exact supplied timestamp, never the span between samples. */
export function eventSeekTime(event: ReportEvent, timeIndex?: number): number | null {
  if (timeIndex === undefined) return event.seek?.time ?? null;
  return Number.isInteger(timeIndex) && timeIndex >= 0 ? event.times?.[timeIndex] ?? null : null;
}

export function eventTimingLabel(event: ReportEvent): string {
  if (!event.seek) return event.frames ? 'No time mapping — cannot seek' : 'No time data — cannot seek';
  const source = { event: 'Explicit time', frameTimes: 'frameTimes mapping', fps: 'Explicit fps + frame0 mapping' }[event.seek.source];
  return `${source} · ${event.seek.time} s`;
}

export function eventCoordinates(event: ReportEvent): string {
  const labels: string[] = [];
  if (event.frames) labels.push(`F${event.frames[0]}–${event.frames[1]}`);
  if (event.field === 'uncovered' && event.times) labels.push(`${event.times.length} discrete times`);
  else if (event.timeInterval) labels.push(`${event.timeInterval.start}–${event.timeInterval.end} s (${event.timeInterval.endKind === 'boundary' ? 'end boundary' : 'frame time'})`);
  else if (event.seek) labels.push(`${event.seek.time} s`);
  return labels.join(' · ');
}

export function reportCounts(report: ReportSeeds) {
  return {
    events: report.categories.reduce((sum, category) => sum + category.events.length, 0),
    empty: report.categories.filter(category => category.state === 'empty').map(category => category.field),
    missing: reportFields.filter(field => !report.categories.some(category => category.field === field)),
  };
}

export function targetLabel(target: ReportTarget): string { return `${target.kind}:${target.name}`; }

export function createReportView({
 el,select,button,option,text,reportSource,assetUrl,catalog,pause,seekMarker,hasPlayback,selectTarget,message,
}:{
 el:typeof panelNode;select:(id:string)=>HTMLSelectElement;button:(id:string)=>HTMLButtonElement;
 option:(value:string,label:string)=>HTMLOptionElement;text:(id:string,value:string)=>void;
 reportSource:()=>ReportSeeds|null;assetUrl:(path:string)=>string;catalog:()=>FeedbackCatalog;
 pause:()=>void;seekMarker:(clip:string|undefined,exact:number,what:string)=>boolean;
 hasPlayback:()=>boolean;selectTarget:(target:ReportTarget)=>void;message:(value:string)=>void;
}) {
 const reportPageSize = 8;
 let reportPage = 0;
 let selectedReportEvent: ReportEvent | null = null;
 let selectedReportTime: number | undefined;
 let selectedReportTarget: number | undefined;

 function reportEvents(): ReportEvent[] {
   const field = select('report-category').value;
   return reportSource()?.categories.filter(category => field === 'all' || category.field === field).flatMap(category => category.events) ?? [];
 }

 function initReport(): void {
   const report = reportSource();
   el('report-browser').hidden = !report; el('report-unavailable').hidden = !!report;
   if (!report) { text('report-summary', 'Not supplied'); return; }
   const counts = reportCounts(report); text('report-summary', `${counts.events} events · ${counts.empty.length} explicitly empty categories`);
   const source = el<HTMLAnchorElement>('report-source-link'); source.hidden = false; source.href = assetUrl(report.path);
   const filter = select('report-category'); filter.replaceChildren(option('all', 'All events'));
   for (const category of report.categories) filter.append(option(category.field, `${category.field} · ${category.state === 'empty' ? 'none' : category.events.length}`));
   const empty = el('report-empty-categories'); empty.replaceChildren();
   for (const field of counts.empty) { const label = document.createElement('span'); label.textContent = `${field}: none`; empty.append(label); }
   el('report-missing').hidden = !counts.missing.length;
   text('report-missing', counts.missing.length ? `Fields not supplied: ${counts.missing.join(', ')} (not classified as none)` : '');
   renderReportEvents();
 }

 function renderReportEvents(): void {
   const events = reportEvents();
   const pages = Math.ceil(events.length / reportPageSize); reportPage = Math.max(0, Math.min(reportPage, Math.max(0, pages - 1)));
   const start = reportPage * reportPageSize, rows = events.slice(start, start + reportPageSize);
   text('report-page', rows.length ? `${start + 1}–${start + rows.length} / ${events.length}` : '0 / 0');
   button('report-previous').disabled = reportPage === 0; button('report-next').disabled = reportPage >= pages - 1;
   const list = el('report-events'); list.replaceChildren();
   for (const event of rows) {
     const row = document.createElement('li'), item = document.createElement('button'); item.type = 'button'; item.setAttribute('aria-current', String(event.id === selectedReportEvent?.id));
     const title = document.createElement('strong'); title.textContent = `${event.field} · ${eventCoordinates(event)}`;
     const targets = document.createElement('small'); targets.textContent = event.targets.length ? event.targets.map(targetLabel).join(' · ') : 'No bone/slot mapping';
     const timing = document.createElement('small'); timing.textContent = eventTimingLabel(event); if (!event.seek) timing.className = 'no-time';
     item.append(title, targets, timing); item.onclick = () => chooseReportEvent(event); row.append(item); list.append(row);
   }
   if (!rows.length) { const empty = document.createElement('li'); empty.className = 'hint'; empty.textContent = select('report-category').value === 'all' ? 'No events supplied.' : 'none · explicitly supplied empty event array'; list.append(empty); }
 }

 function selectReportTarget(): void {
   if (!selectedReportEvent) return;
   const {target}=eventSelection(selectedReportEvent,selectedReportTarget);
   if (!target || !feedbackTargetNames(catalog(),target.kind)?.includes(target.name)) return;
   selectTarget(target);
 }

 function chooseReportEvent(event: ReportEvent): void {
   pause(); selectedReportEvent = event; selectedReportTime = undefined; selectedReportTarget = undefined;
   const selection = eventSelection(event);
   const times = select('report-time'); times.replaceChildren();
   for (const [index, value] of selection.exactTimes.entries()) times.append(option(String(index), `${index + 1}. ${value} s`));
   times.hidden = !selection.exactTimes.length; el('report-time-label').hidden = times.hidden;
   const targets = select('report-target'); targets.replaceChildren(option('', 'Select target'));
   for (const [index, target] of selection.targets.entries()) targets.append(option(String(index), targetLabel(target)));
   el('report-target-control').hidden = selection.targets.length <= 1;
   renderReportSelection(); renderReportEvents();
   if (event.seek) seekReportEvent();
   selectReportTarget();
 }

 function renderReportSelection(): void {
   const event = selectedReportEvent; el('report-selection').hidden = !event; if (!event) return;
   text('report-selection-heading', `${event.field} · ${eventCoordinates(event)}`);
   const exact = eventSeekTime(event, selectedReportTime);
   text('report-timing', event.times?.length ? `${eventTimingLabel(event)} · Preserves ${event.times.length} discrete times. Gaps are not expanded into a continuous interval.` : eventTimingLabel(event));
   button('report-seek').disabled = exact === null;
   text('report-provenance', `Source ${event.source.path}${event.source.pointer}${Object.keys(event.provenance).length ? ' · Original identifiers: ' + JSON.stringify(event.provenance) : ''}`);
   text('report-details', JSON.stringify({ source: event.source, frames: event.frames, times: event.times, timeInterval: event.timeInterval, durationSeconds: event.durationSeconds, targets: event.targets, provenance: event.provenance, details: event.details }, null, 2));
 }

 function seekReportEvent(): void {
   const event = selectedReportEvent; if (!event) return;
   const exact = eventSeekTime(event, selectedReportTime); if (exact === null) return;
   if (!seekMarker(reportSource()?.animation, exact, 'Report')) return;
   message(hasPlayback() ? `Selected report time ${exact} s.` : `Report time ${exact} s · no playback reference; time display only.`);
 }

 function bind():void {
   select('report-category').onchange = () => { reportPage = 0; renderReportEvents(); };
   button('report-previous').onclick = () => { reportPage--; renderReportEvents(); };
   button('report-next').onclick = () => { reportPage++; renderReportEvents(); };
   button('report-seek').onclick = seekReportEvent;
   select('report-time').onchange = () => { selectedReportTime = Number(select('report-time').value); renderReportSelection(); seekReportEvent(); };
   select('report-target').onchange = () => { const value = select('report-target').value; selectedReportTarget = value ? Number(value) : undefined; selectReportTarget(); };
 }

 function state():Record<string,string|number|null> {
  return {reportCategory:select('report-category').value,reportPage,reportEvent:selectedReportEvent?.id??null,reportTime:selectedReportTime??null,reportTarget:selectedReportTarget??null};
 }

 function restore(value:Record<string,string|number|null>):void {
  if(typeof value.reportCategory==='string'&&[...select('report-category').options].some(o=>o.value===value.reportCategory))select('report-category').value=value.reportCategory;
  if(typeof value.reportPage==='number'&&Number.isSafeInteger(value.reportPage)&&value.reportPage>=0)reportPage=value.reportPage;
  selectedReportEvent=typeof value.reportEvent==='string'?reportSource()?.categories.flatMap(c=>c.events).find(e=>e.id===value.reportEvent)??null:null;
  selectedReportTime=typeof value.reportTime==='number'?value.reportTime:undefined;
  selectedReportTarget=typeof value.reportTarget==='number'?value.reportTarget:undefined;
  renderReportEvents();renderReportSelection();
 }
 return {bind,init:initReport,state,restore};
}
