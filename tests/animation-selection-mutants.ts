import { expect } from 'bun:test';
import { readFileSync } from 'node:fs';

export const moduleUrl = (source: string) => {
  const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(source)
    .replaceAll('../src/', new URL('../src/', import.meta.url).href)
    .replaceAll('./', new URL('../web/', import.meta.url).href);
  return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
};

export function readWeb(name: string) {
  return readFileSync(new URL(`../web/${name}.ts`, import.meta.url), 'utf8');
}

export function withController(name: string, source: string) {
  const panel = readWeb('animation-inspection');
  const path = `./${name}.ts`;
  expect(panel).toContain(path);
  return import(moduleUrl(panel.replace(path, moduleUrl(source))));
}
