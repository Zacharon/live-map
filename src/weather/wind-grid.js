// Fast bilinear sampling of the compact wind field that wind-field.js validates.
// Grid layout (as validated): lats north -> south or south -> north, lons ascending, u/v row-major by lat.
// u is the eastward component and v the northward component, in m/s.

import { meteorologicalToFromDirection, validateWindField } from "../map/wind-field.js";

/** Validate with the shared wind-field.js rules, plus the regular-grid checks this sampler needs. */
export function checkWindField(field) {
  const base = validateWindField(field);
  const errors = [...base.errors];
  const grid = field?.grid;
  if (grid && Array.isArray(grid.lats) && Array.isArray(grid.lons)) {
    if (grid.u?.length !== grid.lats.length * grid.lons.length) errors.push("u/v length does not match lats x lons");
    if (grid.lats.length < 2 || grid.lons.length < 2) errors.push("grid needs at least 2 x 2 points");
    const dLat = grid.lats[1] - grid.lats[0];
    const dLon = grid.lons[1] - grid.lons[0];
    if (!(dLon > 0) || grid.lons.some((lon, i) => i > 0 && Math.abs(lon - grid.lons[i - 1] - dLon) > 1e-6)) errors.push("lons must be evenly spaced and ascending");
    if (!dLat || grid.lats.some((lat, i) => i > 0 && Math.abs(lat - grid.lats[i - 1] - dLat) > 1e-6)) errors.push("lats must be evenly spaced");
  }
  return { valid: errors.length === 0, errors };
}

export function createGridSampler(field) {
  const { lats, lons, u, v } = field.grid;
  const nLat = lats.length;
  const nLon = lons.length;
  const lat0 = lats[0];
  const dLat = lats[1] - lats[0];
  const lon0 = lons[0];
  const dLon = lons[1] - lons[0];
  const global = Math.abs(dLon * nLon - 360) < 1e-6;
  const latMin = Math.min(lats[0], lats[nLat - 1]);
  const latMax = Math.max(lats[0], lats[nLat - 1]);

  function at(i, j) {
    const idx = i * nLon + j;
    const uu = u[idx];
    const vv = v[idx];
    return uu == null || vv == null ? null : [uu, vv];
  }

  /** Returns { u, v } in m/s or null outside the grid. */
  return function sample(lat, lon) {
    if (!(lat >= latMin && lat <= latMax)) return null;
    const x = (((lon - lon0) % 360) + 360) % 360 / dLon;
    if (!global && x > nLon - 1) return null;
    const y = (lat - lat0) / dLat;
    const i0 = Math.min(nLat - 2, Math.max(0, Math.floor(y)));
    const fy = y - i0;
    const j0 = Math.min(nLon - 1, Math.floor(x));
    const fx = x - j0;
    const j1 = global ? (j0 + 1) % nLon : Math.min(nLon - 1, j0 + 1);
    const a = at(i0, j0);
    const b = at(i0, j1);
    const c = at(i0 + 1, j0);
    const d = at(i0 + 1, j1);
    if (!a || !b || !c || !d) return null;
    const top0 = a[0] + (b[0] - a[0]) * fx;
    const top1 = a[1] + (b[1] - a[1]) * fx;
    const bot0 = c[0] + (d[0] - c[0]) * fx;
    const bot1 = c[1] + (d[1] - c[1]) * fx;
    return { u: top0 + (bot0 - top0) * fy, v: top1 + (bot1 - top1) * fy };
  };
}

/** Describe a vector the way forecasters do: speed, and the compass direction the wind comes FROM. */
export function describeWind(u, v) {
  const speed = Math.hypot(u, v);
  const from = meteorologicalToFromDirection(u, v);
  const points = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return { speed, fromDeg: from, fromCompass: points[Math.round(from / 22.5) % 16] };
}

/**
 * Screen velocity in Web Mercator pixels for a wind vector at a latitude.
 * East is +x, north is -y. Mercator is conformal, so both axes stretch by 1 / cos(lat).
 */
export function screenVelocity(u, v, lat, scale = 0.12) {
  const stretch = 1 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return { dx: u * scale * stretch, dy: -v * scale * stretch };
}
