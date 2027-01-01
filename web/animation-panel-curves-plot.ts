import type { channelSegments, InspectionTrack } from '../src/animation-inspection.ts';
import { formatSeconds } from './format-seconds.ts';
import { svg } from './svg-elements.ts';

const NS = 'http://www.w3.org/2000/svg';
type Project = (time: number, value: number) => { x: number; y: number };

/** The stored curve and its runtime cursor share the controller's projection, including frozen drag bounds. */
export class CurvePlot {
  private cursor: SVGCircleElement | null = null;
  private project: Project | null = null;
  private handles: SVGCircleElement[] = [];

  constructor(
    private readonly host: SVGSVGElement,
    private readonly start: (event: PointerEvent) => void,
  ) {}

  clear() {
    for (const handle of this.handles) handle.removeEventListener('pointerdown', this.start);
    this.handles = [];
    this.host.replaceChildren();
    this.cursor = null;
    this.project = null;
  }

  draw(
    track: InspectionTrack, field: string, segments: ReturnType<typeof channelSegments>,
    selected: number, editable: boolean, { low, high, end }: { low: number; high: number; end: number },
    plot: Project,
  ) {
    this.project = plot;
    const host = this.host;
    host.append(svg(NS, 'path', { d: 'M48 20 V195 H776', class: 'animation-axes' }));
    for (const [time, value] of [[0, low], [end, high]]) {
      const label = svg(NS, 'text', { x: time === 0 ? 48 : 650, y: time === 0 ? 220 : 15 });
      label.textContent = `${formatSeconds(time)} s · ${formatSeconds(value)}`;
      host.append(label);
    }
    for (const [index, s] of segments.entries()) {
      const a = plot(...s.from), b = plot(...s.to);
      let d = `M${a.x} ${a.y}`;
      if (Array.isArray(s.curve)) {
        const c = plot(s.curve[0]!, s.curve[1]!), e = plot(s.curve[2]!, s.curve[3]!);
        d += ` C${c.x} ${c.y} ${e.x} ${e.y} ${b.x} ${b.y}`;
        const line = svg(NS, 'path', { d: `M${a.x} ${a.y} L${c.x} ${c.y} M${b.x} ${b.y} L${e.x} ${e.y}`, class: 'animation-handles' });
        line.dataset.handleLines = String(index);
        host.append(line);
        for (const [handle, point] of [[1, c], [2, e]] as const) {
          const circle = svg(NS, 'circle', {
            cx: point.x, cy: point.y, r: editable ? 5 : 3, class: `animation-handle${index === selected ? ' active' : ''}`,
          });
          circle.dataset.curveHandle = String(handle);
          circle.dataset.segment = String(index);
          circle.dataset.editable = String(editable);
          circle.addEventListener('pointerdown', this.start);
          this.handles.push(circle);
          host.append(circle);
        }
      } else d += s.curve === 'stepped' ? ` H${b.x} V${b.y}` : ` L${b.x} ${b.y}`;
      const path = svg(NS, 'path', { d, class: 'animation-curve' });
      path.dataset.segment = String(index);
      path.dataset.stored = JSON.stringify(s);
      host.append(path);
    }
    for (const key of track.keys) {
      const point = plot(key.time, key[field] as number);
      host.append(svg(NS, 'circle', { cx: point.x, cy: point.y, r: 3, class: 'animation-curve-key' }));
    }
    this.cursor = svg(NS, 'circle', { r: 5, class: 'animation-runtime-cursor' });
    host.append(this.cursor);
  }

  update(time: number, value: number | null) {
    const cursor = this.cursor;
    if (!cursor || !this.project) return;
    const set = (name: string, v: string) => {
      if (cursor.getAttribute(name) !== v) cursor.setAttribute(name, v);
    };
    const p = value === null ? null : this.project(time, value);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      set('visibility', 'hidden');
      return;
    }
    set('visibility', 'visible');
    set('cx', String(p.x));
    set('cy', String(p.y));
  }
}
