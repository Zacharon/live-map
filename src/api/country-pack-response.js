// /api/country-pack: the newest country pack, for the profile pages.
//
// CAIRN replaces one file on a GitHub release every week. This route reads it, keeps the known fields and
// caches the answer, so new facts reach the site with no deploy. Without a published pack, or when GitHub
// does not answer, it says so and the page uses the copy that ships with the site.
import { PACK_MAX_BYTES, readPack } from '../profiles/pack.js';
import { publicJson, publishedFile, releaseUrl, wrongMethod } from './published-file.js';

const PATH = 'country-pack/country-pack.json';
export const PACK_URL = releaseUrl(PATH);
export const packFile = publishedFile({ path: PATH, maxBytes: PACK_MAX_BYTES, read: readPack, freshMs: 6 * 3600000 });
export const clearCountryPackCache = () => packFile.clear();

export async function createCountryPackResponse(request, options = {}) {
  const refused = wrongMethod(request);
  if (refused) return refused;
  const { value } = await packFile.get(options);
  return value ? publicJson({ available: true, pack: value }, 6 * 3600) : publicJson({ available: false }, 900);
}
