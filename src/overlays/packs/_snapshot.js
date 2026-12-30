// Shared helper for the overlay packs. Files starting with an underscore are helpers, not packs.
// Snapshots live in data/overlays/ and are fetched lazily through a URL relative to this module, so
// importing a pack loads nothing. Point files store rows [lon, lat, ...fields]; line and area files
// store GeoJSON features. See docs/OVERLAY_DATA.md.

export const SNAPSHOT_SCHEMA = 'live-map-overlay-snapshot/1';
const FILE_BASE = new URL('../../../data/overlays/', import.meta.url);
const cache = new Map();

export const SENSITIVE_NOTE = 'Off by default. Maps only what a public source already maps, at that source\'s precision. It is not live and never shows people, units or movements.';

export const LICENSES = Object.freeze({
  ccBy4: { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
  cc0: { license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  odbl: { license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/' },
  odcBy: { license: 'ODC-By 1.0', licenseUrl: 'https://opendatacommons.org/licenses/by/1-0/' },
  naturalEarth: { license: 'Public domain (Natural Earth)', licenseUrl: 'https://www.naturalearthdata.com/about/terms-of-use/' },
  ourAirports: { license: 'Public domain (OurAirports)', licenseUrl: 'https://ourairports.com/data/' },
  usGov: { license: 'US public domain', licenseUrl: 'https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits' },
  nws: { license: 'US public domain', licenseUrl: 'https://www.weather.gov/disclaimer' },
});

export const OSM = { name: 'OpenStreetMap via Overpass API', url: 'https://www.openstreetmap.org/copyright', ...LICENSES.odbl, attribution: 'Contains information from OpenStreetMap, ODbL 1.0, copyright OpenStreetMap contributors.' };
export const WIKIDATA = { name: 'Wikidata', url: 'https://www.wikidata.org/', ...LICENSES.cc0, attribution: 'Wikidata contributors, CC0 1.0. Volunteer-maintained and unverified.' };
export const naturalEarth = (file) => ({ name: `Natural Earth ${file}`, url: 'https://www.naturalearthdata.com/downloads/', ...LICENSES.naturalEarth, attribution: 'Made with Natural Earth (public domain).' });

export async function getJson(url, signal) {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${url.startsWith('/') ? 'Live Map server' : new URL(url).host} returned HTTP ${response.status}`);
  return response.json();
}

/** Waits for a shared promise, or stops waiting when this caller's signal aborts. The promise itself carries on. */
export function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

// The fetch takes no signal: the promise is cached and shared, so no one caller may cancel it.
export function loadFile(file, name = `Snapshot ${file}`) {
  if (!cache.has(file)) {
    const promise = fetch(new URL(file, FILE_BASE), { headers: { Accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
        return response.json();
      })
      .then((body) => {
        if (body?.schema !== SNAPSHOT_SCHEMA) throw new Error(`${name} has an unknown schema`);
        return body;
      });
    // A failed load must not poison later attempts.
    promise.catch(() => cache.delete(file));
    cache.set(file, promise);
  }
  return cache.get(file);
}

export function expandSnapshot(body, describe) {
  if (Array.isArray(body.features)) {
    return {
      type: 'FeatureCollection',
      asOf: body.asOf,
      features: describe ? body.features.map((f) => ({ ...f, properties: describe(f.properties) })) : body.features,
    };
  }
  const { fields, rows } = body;
  const features = rows.map((row) => {
    const properties = {};
    fields.forEach((field, index) => {
      const value = row[index + 2];
      if (value !== null && value !== undefined) properties[field] = value;
    });
    return { type: 'Feature', properties: describe ? describe(properties) : properties, geometry: { type: 'Point', coordinates: [row[0], row[1]] } };
  });
  return { type: 'FeatureCollection', asOf: body.asOf, features };
}

/** Builds one static overlay definition backed by a snapshot file. */
export function snapshotLayer({ id, file, describe, source, sensitivity = 'normal', ...rest }) {
  return {
    id,
    static: true,
    sensitivity,
    ...(sensitivity === 'sensitive' ? { sensitiveNote: SENSITIVE_NOTE } : {}),
    snapshot: file,
    source,
    load: async ({ signal } = {}) => expandSnapshot(await abortable(loadFile(file), signal), describe),
    ...rest,
  };
}

/** Adds the capacity to the type text, for example "solar, 45 MW", and drops fields the engine does not show. */
export const withCapacity = (properties) => {
  const rest = { ...properties };
  delete rest.capacityMw;
  delete rest.commissioned;
  return Number.isFinite(properties.capacityMw) ? { ...rest, type: `${properties.type}, ${properties.capacityMw} MW` } : rest;
};

export const epochToIso = (value) => (Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : undefined);
