import {readFile, readdir} from 'node:fs/promises';

/** Negative source assertions cover the whole inspector, including extracted modules. */
export async function inspectorSource() {
  const web = new URL('../../web/', import.meta.url);
  const modules = (await readdir(web)).filter(name => name.startsWith('inspector-') && name.endsWith('.ts')).sort();
  return (await Promise.all(modules.map(name => readFile(new URL(name, web), 'utf8')))).join('\n');
}
