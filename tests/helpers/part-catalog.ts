import { loadPartModel, type PartEntry } from '../../web/part-selection.ts';

export async function loadPartCatalog(
  url: string,
  sha256: string,
  slots: readonly string[],
  fetcher: typeof fetch = fetch
): Promise<PartEntry[]> {
  return (await loadPartModel(url, sha256, slots, fetcher)).entries;
}
