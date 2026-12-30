import { runInNewContext } from 'node:vm';
import type { InputCdpSession } from '../parts-explorer-browser.ts';
import type { PartsViewShotTarget } from './parts-view-shots.ts';

// Disposable DOM/CDP test double. It creates no owner act or persisted Review state.
export function pageFixture(target: PartsViewShotTarget, pinchScale = 1, options?: {
  offsetX?: number;
  canvasWidth?: number;
  canvasHeight?: number;
  panScale?: number;
  failPanMove?: boolean;
  panZoomScale?: number;
  panView?: string;
}) {
  let zoom = 1;
  let view = 'item';
  let footprints = false;
  const canvasWidth = options?.canvasWidth ?? (target.mode === 'atlas' ? 20 : 30);
  const canvasHeight = options?.canvasHeight ?? (target.mode === 'atlas' ? 20 : 32);
  let offsetX = options?.offsetX ?? 0;
  let offsetY = 0;
  let held: { x: number; y: number } | undefined;
  const mouseEvents: { type: string; x: number; y: number }[] = [];
  const actions: string[] = [];
  const touches: { x: number; y: number; id: number }[][] = [];
  const nodes: Record<string, any> = {};
  for (const [id, left] of [['pv-footprints', 0], ['native-one', 20], ['page', 40]] as const) {
    nodes[id] = {
      disabled: false,
      contains: (node: unknown) => node === nodes[id],
      getBoundingClientRect: () => ({ left, top: 0, width: 10, height: 10 }),
    };
  }
  const stageLayoutNode: Record<string, any> = {
    id: 'stage-layout',
    tagName: 'DIV',
    className: 'pv-canvas-wrap',
    parentElement: null,
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 400, height: 200 }),
  };
  const rigPaneNode: Record<string, any> = {
    id: 'rig-pane',
    tagName: 'SECTION',
    className: 'stage-pane',
    parentElement: stageLayoutNode,
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 400, height: 200 }),
  };
  const labelSpanNode = {
    textContent: 'lantern',
    getBoundingClientRect: () => ({
      left: 260 + offsetX,
      top: 160 + offsetY - 6 * zoom,
      width: 14 * zoom,
      height: 4 * zoom,
    }),
  };
  const regionBoxNode = {
    dataset: { region: 'lantern', x: '0', y: '0', w: String(canvasWidth), h: String(canvasHeight) },
    getBoundingClientRect: () => ({
      left: 260 + offsetX,
      top: 160 + offsetY,
      width: canvasWidth * zoom,
      height: canvasHeight * zoom,
    }),
    querySelector: (sel: string) => sel === 'span' ? labelSpanNode : null,
  };
  Object.assign(nodes, {
    'pv-atlas-switch': { hidden: target.mode === 'parts' },
    'pv-assemble': { getAttribute: () => 'false' },
    'rig-label': {
      getBoundingClientRect: () => ({ left: 106, top: 104, width: 80, height: 18 }),
    },
    'rig-root': {
      style: {
        get left() { return `${160 + offsetX}px`; },
        get top() { return `${60 + offsetY}px`; },
      },
      getBoundingClientRect: () => ({
        left: 260 + offsetX,
        top: 160 + offsetY,
        width: canvasWidth * zoom,
        height: canvasHeight * zoom,
      }),
    },
    'rig-viewport': {
      parentElement: rigPaneNode,
      clientLeft: 0,
      clientTop: 0,
      clientWidth: 400,
      clientHeight: 200,
      contains: (node: unknown) => node === nodes['rig-viewport'],
      getBoundingClientRect: () => ({ left: 100, top: 100, width: 400, height: 200 }),
    },
    'pv-canvas': {
      width: canvasWidth,
      height: canvasHeight,
      getBoundingClientRect: () => ({
        left: 260 + offsetX,
        top: 160 + offsetY,
        width: canvasWidth * zoom,
        height: canvasHeight * zoom,
      }),
    },
  });
  nodes['native-one'].getAttribute = () => String(zoom === 1);
  Object.defineProperty(nodes['pv-footprints'], 'checked', { get: () => footprints });
  Object.defineProperty(nodes, 'zoom-value', { get: () => ({ textContent: zoom === 1 ? '1:1' : `${(zoom * 100).toFixed(1)}%` }) });
  const document = {
    documentElement: { lang: target.language, clientWidth: 1280, clientHeight: 800 },
    body: {},
    getElementById: (id: string) => nodes[id],
    querySelector: (selector: string) => {
      if (selector === '[data-pv-view][aria-pressed="true"]') return { dataset: { pvView: view } };
      if (selector === '[data-pv-view="page"]') return nodes.page;
      if (selector === '.pv-box[data-region]') return view === 'page' ? regionBoxNode : null;
      return nodes[selector.slice(1)];
    },
    querySelectorAll: (selector: string) => {
      if (selector === '.pv-box[data-region]') return view === 'page' ? [regionBoxNode] : [];
      return [];
    },
    elementFromPoint: (x: number, y: number) => y === 5
      ? Object.values(nodes).find(node => node.getBoundingClientRect?.().left === x - 5)
      : nodes['rig-viewport'].panBlocked ? null : nodes['rig-viewport'].hitTarget ?? nodes['rig-viewport'],
  };
  const page: InputCdpSession = {
    async evaluate(expression) {
      return runInNewContext(expression, {
        document,
        getComputedStyle: (node: unknown) => node === regionBoxNode
          ? { outlineStyle: 'solid', outlineWidth: '1px', outlineOffset: '0px' }
          : { transform: String(zoom), overflow: 'hidden', overflowX: 'hidden', overflowY: 'hidden' },
        DOMMatrix: class {
          a: number;
          b = 0;
          c = 0;
          d: number;
          e = 0;
          f = 0;
          constructor(value: string) {
            this.a = Number(value);
            this.d = Number(value);
          }
        },
      });
    },
    async mouse(type, x, y) {
      mouseEvents.push({ type, x, y });
      if (type === 'mousePressed' && y !== 5) held = { x, y };
      if (type === 'mouseMoved' && held) {
        if (options?.failPanMove) throw new Error('PLANTED_PAN_MOVE_FAILURE');
        offsetX += (x - held.x) * (options?.panScale ?? 1);
        offsetY += (y - held.y) * (options?.panScale ?? 1);
        held = { x, y };
        zoom *= options?.panZoomScale ?? 1;
        view = options?.panView ?? view;
      }
      if (type === 'mouseReleased' && held) {
        held = undefined;
        return;
      }
      if (type === 'mouseReleased') {
        const pressed = x === 5 ? 'footprints' : x === 25 ? 'native' : 'page';
        actions.push(pressed);
        if (pressed === 'footprints') footprints = !footprints;
        if (pressed === 'native') zoom = 1;
        if (pressed === 'page') {
          view = 'page';
          zoom = 1;
        }
      }
    },
    async touch(type, points) {
      actions.push(type);
      touches.push(points);
      if (type === 'touchMove') {
        const start = touches[0]!;
        zoom *= ((points[1]!.x - points[0]!.x) / (start[1]!.x - start[0]!.x)) * pinchScale;
      }
    },
    async setViewport() {},
    async goto() {},
    async close() {},
    async screenshot() { return Buffer.alloc(0); },
  };
  return { page, actions, touches, nodes, mouseEvents, get pointerHeld() { return held !== undefined; } };
}
