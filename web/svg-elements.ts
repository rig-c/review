type SvgNamespace = 'http://www.w3.org/2000/svg';
type SvgAttributes = Record<string, string | number>;

export function svg<K extends keyof SVGElementTagNameMap>(namespace: SvgNamespace, tag: K, attrs: SvgAttributes): SVGElementTagNameMap[K];
export function svg(namespace: SvgNamespace, tag: string, attrs: SvgAttributes): SVGElement;
export function svg(namespace: SvgNamespace, tag: string, attrs: SvgAttributes): SVGElement {
  const element = document.createElementNS(namespace, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  return element;
}
