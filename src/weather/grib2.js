// Minimal GRIB2 reader for NOAA GFS and GFS-Wave fields on a regular lat/lon grid.
// Written from the WMO FM 92 GRIB edition 2 manual (sections 0-8, grid template 3.0,
// product templates 4.0 and 4.8 (statistics over a time interval), data templates 5.0 simple
// packing and 5.2/5.3 complex packing with spatial differencing, and the section 6 bitmap).
// No third-party code. Anything outside that scope throws, so an unexpected file fails loudly
// instead of decoding to wrong numbers. JPEG 2000 packing (5.40) is not supported.

class BitReader {
  constructor(bytes, byteOffset) {
    this.bytes = bytes;
    this.pos = byteOffset * 8;
  }
  read(bits) {
    let value = 0;
    let left = bits;
    // Whole runs of bits per byte rather than one bit at a time: a wave grid has a million points.
    while (left > 0) {
      const byte = this.bytes[this.pos >> 3];
      if (byte === undefined) throw new Error("GRIB2 data section ended early");
      const avail = 8 - (this.pos & 7);
      const take = avail < left ? avail : left;
      value = value * (1 << take) + ((byte >> (avail - take)) & ((1 << take) - 1));
      left -= take;
      this.pos += take;
    }
    return value;
  }
  align() {
    this.pos = Math.ceil(this.pos / 8) * 8;
  }
}

function u8(b, o) { return b[o]; }
function u16(b, o) { return b[o] * 256 + b[o + 1]; }
function u32(b, o) { return ((b[o] * 256 + b[o + 1]) * 256 + b[o + 2]) * 256 + b[o + 3]; }
/** GRIB2 signed integers are sign-and-magnitude, not two's complement. */
function signMag(value, bits) {
  const sign = 2 ** (bits - 1);
  return value >= sign ? -(value - sign) : value;
}
function s16(b, o) { return signMag(u16(b, o), 16); }
function s32(b, o) { return signMag(u32(b, o), 32); }
function f32(b, o) { return new DataView(b.buffer, b.byteOffset + o, 4).getFloat32(0, false); }

const MAX_POINTS = 4_000_000;

function readGrid(b, o, length) {
  if (length < 14) throw new Error("GRIB2 section 3 is truncated");
  const template = u16(b, o + 12);
  if (template !== 0) throw new Error(`GRIB2 grid template 3.${template} is not supported (only 3.0 lat/lon)`);
  if (length < 72) throw new Error("GRIB2 grid template 3.0 is truncated");
  const ni = u32(b, o + 30);
  const nj = u32(b, o + 34);
  const basicAngle = u32(b, o + 38);
  const subdivisions = u32(b, o + 42);
  let unit;
  if (basicAngle === 0 || basicAngle === 0xffffffff) {
    unit = 1e-6;
  } else {
    if (subdivisions === 0) throw new Error("GRIB2 grid subdivisions cannot be zero");
    unit = basicAngle / subdivisions;
  }
  return {
    ni,
    nj,
    la1: s32(b, o + 46) * unit,
    lo1: s32(b, o + 50) * unit,
    la2: s32(b, o + 55) * unit,
    lo2: s32(b, o + 59) * unit,
    di: u32(b, o + 63) * unit,
    dj: u32(b, o + 67) * unit,
    scanMode: u8(b, o + 71),
  };
}

const TIME_UNIT_HOURS = { 0: 1 / 60, 1: 1, 2: 24, 10: 3, 11: 6, 12: 12 };

function readProduct(b, o, length) {
  if (length < 9) throw new Error("GRIB2 section 4 is truncated");
  const template = u16(b, o + 7);
  if (template !== 0 && template !== 8) throw new Error(`GRIB2 product template 4.${template} is not supported (only 4.0 and 4.8)`);
  if (length < (template === 8 ? 53 : 28)) throw new Error(`GRIB2 product template 4.${template} is truncated`);
  const unitHours = TIME_UNIT_HOURS[u8(b, o + 17)];
  if (unitHours === undefined) throw new Error("GRIB2 forecast time unit is not supported");
  const surfaceScale = signMag(u8(b, o + 23), 8);
  const product = {
    productTemplate: template,
    category: u8(b, o + 9),
    number: u8(b, o + 10),
    forecastHours: s32(b, o + 18) * unitHours,
    surfaceType: u8(b, o + 22),
    surfaceValue: s32(b, o + 24) / 10 ** surfaceScale,
  };
  if (template === 8) {
    // 4.8: octet 47 statistical process (0 average, 1 accumulation), 49 time unit, 50-53 length.
    // The forecast time above is the start of the interval.
    const lengthUnit = TIME_UNIT_HOURS[u8(b, o + 48)];
    if (lengthUnit === undefined) throw new Error("GRIB2 statistical time unit is not supported");
    product.statistic = { process: u8(b, o + 46), startHours: product.forecastHours, lengthHours: u32(b, o + 49) * lengthUnit };
  }
  return product;
}

function readRepresentation(b, o, length) {
  if (length < 20) throw new Error("GRIB2 section 5 is truncated");
  const template = u16(b, o + 9);
  const base = {
    template,
    points: u32(b, o + 5),
    reference: f32(b, o + 11),
    binaryScale: s16(b, o + 15),
    decimalScale: s16(b, o + 17),
    bits: u8(b, o + 19),
  };
  if (template === 0) return base;
  if (template !== 3 && template !== 2) throw new Error(`GRIB2 data template 5.${template} is not supported`);
  if (length < (template === 3 ? 49 : 47)) throw new Error(`GRIB2 data template 5.${template} is truncated`);
  return {
    ...base,
    splitting: u8(b, o + 21),
    missingManagement: u8(b, o + 22),
    groups: u32(b, o + 31),
    widthReference: u8(b, o + 35),
    widthBits: u8(b, o + 36),
    lengthReference: u32(b, o + 37),
    lengthIncrement: u8(b, o + 41),
    lastLength: u32(b, o + 42),
    lengthBits: u8(b, o + 46),
    order: template === 3 ? u8(b, o + 47) : 0,
    extraOctets: template === 3 ? u8(b, o + 48) : 0,
  };
}

function unpackSimple(rep, b, o) {
  if (rep.points > MAX_POINTS) throw new Error(`GRIB2 point count ${rep.points} exceeds limit`);
  // Zero bits means every value equals the reference value.
  if (rep.bits === 0) return new Float64Array(rep.points).fill(rep.reference * 10 ** -rep.decimalScale);
  const reader = new BitReader(b, o);
  const out = new Float64Array(rep.points);
  const scale = 2 ** rep.binaryScale;
  const dec = 10 ** -rep.decimalScale;
  for (let i = 0; i < rep.points; i += 1) out[i] = (rep.reference + reader.read(rep.bits) * scale) * dec;
  return out;
}

function unpackComplex(rep, b, o) {
  if (rep.points > MAX_POINTS) throw new Error(`GRIB2 point count ${rep.points} exceeds limit`);
  if (rep.groups > MAX_POINTS) throw new Error(`GRIB2 group count ${rep.groups} exceeds limit`);
  if (rep.order > 2) throw new Error(`GRIB2 spatial differencing order ${rep.order} is not supported`);
  if (rep.points === 0) return new Float64Array(0);
  if (rep.missingManagement !== 0) throw new Error("GRIB2 complex packing with missing values is not supported");
  const reader = new BitReader(b, o);
  const n = rep.extraOctets;
  const initial = [];
  let minimum = 0;
  if (rep.order > 0) {
    for (let k = 0; k < rep.order; k += 1) initial.push(signMag(reader.read(n * 8), n * 8));
    minimum = signMag(reader.read(n * 8), n * 8);
  }
  const ng = rep.groups;
  const refs = new Float64Array(ng);
  for (let g = 0; g < ng; g += 1) refs[g] = reader.read(rep.bits);
  reader.align();
  const widths = new Float64Array(ng);
  for (let g = 0; g < ng; g += 1) widths[g] = rep.widthReference + reader.read(rep.widthBits);
  reader.align();
  const lengths = new Float64Array(ng);
  for (let g = 0; g < ng; g += 1) lengths[g] = rep.lengthReference + reader.read(rep.lengthBits) * rep.lengthIncrement;
  reader.align();
  if (ng > 0) lengths[ng - 1] = rep.lastLength;
  const total = lengths.reduce((sum, value) => sum + value, 0);
  if (total !== rep.points) throw new Error(`GRIB2 group lengths sum to ${total}, expected ${rep.points}`);
  const raw = new Float64Array(rep.points);
  let index = 0;
  for (let g = 0; g < ng; g += 1) {
    for (let k = 0; k < lengths[g]; k += 1) raw[index++] = refs[g] + reader.read(widths[g]);
  }
  // Undo spatial differencing. The first `order` values are placeholders for the initial values.
  if (rep.order === 1) {
    raw[0] = initial[0];
    for (let i = 1; i < raw.length; i += 1) raw[i] = raw[i] + minimum + raw[i - 1];
  } else if (rep.order === 2) {
    raw[0] = initial[0];
    raw[1] = initial[1];
    for (let i = 2; i < raw.length; i += 1) raw[i] = raw[i] + minimum + 2 * raw[i - 1] - raw[i - 2];
  } else if (rep.order !== 0) {
    throw new Error(`GRIB2 spatial differencing order ${rep.order} is not supported`);
  }
  const scale = 2 ** rep.binaryScale;
  const dec = 10 ** -rep.decimalScale;
  for (let i = 0; i < raw.length; i += 1) raw[i] = (rep.reference + raw[i] * scale) * dec;
  return raw;
}

/** Points whose bitmap bit is 0 have no value (land in a wave grid, for example) and become NaN. */
function expandBitmap(packed, bitmap, total) {
  if (bitmap.length * 8 < total) throw new Error("GRIB2 bitmap is shorter than the grid");
  const out = new Float64Array(total);
  let k = 0;
  for (let i = 0; i < total; i += 1) {
    if ((bitmap[i >> 3] >> (7 - (i & 7))) & 1) {
      if (k >= packed.length) throw new Error("GRIB2 bitmap marks more points than were packed");
      out[i] = packed[k++];
    } else {
      out[i] = Number.NaN;
    }
  }
  if (k !== packed.length) throw new Error(`GRIB2 bitmap marks ${k} points but ${packed.length} were packed`);
  return out;
}

/** Decode every message in a GRIB2 byte buffer. */
export function decodeGrib2(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  const messages = [];
  let p = 0;
  while (p + 16 <= b.length) {
    if (b[p] !== 0x47 || b[p + 1] !== 0x52 || b[p + 2] !== 0x49 || b[p + 3] !== 0x42) throw new Error("Not a GRIB message");
    if (b[p + 7] !== 2) throw new Error(`GRIB edition ${b[p + 7]} is not supported`);
    const hi = u32(b, p + 8);
    const total = hi * 2 ** 32 + u32(b, p + 12);
    if (total < 16 || p + total > b.length) throw new Error("GRIB2 message is truncated");
    const end = p + total;
    let q = p + 16;
    const message = { discipline: b[p + 6] };
    let grid = null;
    let rep = null;
    let bitmap = null;
    while (q < end - 4) {
      const length = u32(b, q);
      const section = b[q + 4];
      if (length < 5 || q + length > end) throw new Error("GRIB2 section length is invalid");
      if (section === 1) {
        if (length < 19) throw new Error("GRIB2 section 1 is truncated");
        message.referenceTime = Date.UTC(u16(b, q + 12), b[q + 14] - 1, b[q + 15], b[q + 16], b[q + 17], b[q + 18]);
      } else if (section === 3) {
        grid = readGrid(b, q, length);
      } else if (section === 4) {
        Object.assign(message, readProduct(b, q, length));
      } else if (section === 5) {
        rep = readRepresentation(b, q, length);
      } else if (section === 6) {
        if (length < 6) throw new Error("GRIB2 section 6 is truncated");
        const indicator = b[q + 5];
        // 255: no bitmap. 0: a bitmap follows. 254 reuses the previous one in this message.
        if (indicator === 0) bitmap = b.subarray(q + 6, q + length);
        else if (indicator === 255) bitmap = null;
        else if (indicator !== 254 || !bitmap) throw new Error(`GRIB2 bitmap indicator ${indicator} is not supported`);
      } else if (section === 7) {
        if (!grid || !rep) throw new Error("GRIB2 data section before grid or representation");
        const gridPoints = grid.ni * grid.nj;
        if (gridPoints > MAX_POINTS) throw new Error(`GRIB2 grid size ${gridPoints} exceeds limit`);
        const data = b.subarray(q + 5, q + length);
        const packed = rep.template === 0 ? unpackSimple(rep, data, 0) : unpackComplex(rep, data, 0);
        const values = bitmap ? expandBitmap(packed, bitmap, gridPoints) : packed;
        if (values.length !== gridPoints) throw new Error("GRIB2 value count does not match the grid");
        messages.push({ ...message, grid, values, packing: `5.${rep.template}`, bitmap: Boolean(bitmap) });
      }
      q += length;
    }
    p = end;
  }
  return messages;
}

/**
 * Resample any regular lat/lon message onto a whole-degree global grid: rows north to south from
 * 90 to -90, columns east from 0 to 359. Points the source grid does not have stay NaN.
 * Source nodes are taken as they are (no averaging), so a value read here is a real model value.
 */
export function globalDegreeGrid(message, { resolution = 1 } = {}) {
  const g = message.grid;
  if (g.scanMode & 0xa0) throw new Error(`GRIB2 scanning mode ${g.scanMode} is not supported`);
  const northward = (g.scanMode & 0x40) !== 0;
  const nLat = Math.round(180 / resolution) + 1;
  const nLon = Math.round(360 / resolution);
  const out = new Float32Array(nLat * nLon).fill(Number.NaN);
  // Some subsets store lo1 as 352.000015: allow a small fraction of a grid step.
  const eps = 1e-3;
  for (let r = 0; r < nLat; r += 1) {
    const lat = 90 - r * resolution;
    const jf = northward ? (lat - g.la1) / g.dj : (g.la1 - lat) / g.dj;
    const j = Math.round(jf);
    if (Math.abs(jf - j) > eps || j < 0 || j >= g.nj) continue;
    for (let c = 0; c < nLon; c += 1) {
      const lon = c * resolution;
      const iff = ((((lon - g.lo1) % 360) + 360) % 360) / g.di;
      const i = Math.round(iff);
      if (Math.abs(iff - i) > eps || i >= g.ni) continue;
      out[r * nLon + c] = message.values[j * g.ni + i];
    }
  }
  return { nLat, nLon, lat0: 90, lon0: 0, dLat: -resolution, dLon: resolution, values: out };
}

/**
 * Bilinear value at a point from any regular lat/lon message (a small subset is fine).
 * Longitudes wrap, so a subset that spans 359.75 to 0 works. Returns null outside the grid
 * or when a neighbour has no value.
 */
export function sampleMessage(message, lat, lon) {
  const g = message.grid;
  const northward = (g.scanMode & 0x40) !== 0;
  const jf = northward ? (lat - g.la1) / g.dj : (g.la1 - lat) / g.dj;
  const iff = ((((lon - g.lo1) % 360) + 360) % 360) / g.di;
  const tol = 1e-6;
  if (jf < -tol || jf > g.nj - 1 + tol || iff > g.ni - 1 + tol) return null;
  const j0 = Math.max(0, Math.min(g.nj - 1, Math.floor(jf + tol)));
  const i0 = Math.max(0, Math.min(g.ni - 1, Math.floor(iff + tol)));
  const j1 = Math.min(g.nj - 1, j0 + 1);
  const i1 = Math.min(g.ni - 1, i0 + 1);
  const fy = Math.max(0, Math.min(1, jf - j0));
  const fx = Math.max(0, Math.min(1, iff - i0));
  const v = (j, i) => message.values[j * g.ni + i];
  const a = v(j0, i0);
  const b = v(j0, i1);
  const c = v(j1, i0);
  const d = v(j1, i1);
  if (![a, b, c, d].every(Number.isFinite)) return null;
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

/** GFS parameter ids (discipline 0, category 2): 2 = UGRD, 3 = VGRD. Surface 103 = height above ground. */
export function isWind10m(message, component) {
  return message.discipline === 0 && message.category === 2 && message.number === (component === "u" ? 2 : 3) && message.surfaceType === 103 && message.surfaceValue === 10;
}

/**
 * Build the compact field wind-field.js validates: lats run north to south, lons 0..360 east,
 * u/v row-major by latitude. `step` keeps every nth grid point.
 */
export function windFieldFromGrib(messages, { step = 1, retrievedAt = Date.now(), source = "" } = {}) {
  const u = messages.find((m) => isWind10m(m, "u"));
  const v = messages.find((m) => isWind10m(m, "v"));
  if (!u || !v) throw new Error("GRIB2 file has no 10 m UGRD/VGRD pair");
  const g = u.grid;
  if (g.ni !== v.grid.ni || g.nj !== v.grid.nj || u.referenceTime !== v.referenceTime || u.forecastHours !== v.forecastHours) throw new Error("U and V grids do not match");
  // Scan mode bit 1 (0x80) set means i runs westward; bit 2 (0x40) set means j runs northward; bit 3 (0x20) column-major.
  if (g.scanMode & 0xa0) throw new Error(`GRIB2 scanning mode ${g.scanMode} is not supported`);
  const northward = (g.scanMode & 0x40) !== 0;
  const lats = [];
  const rows = [];
  for (let j = 0; j < g.nj; j += step) {
    const row = northward ? g.nj - 1 - j : j;
    rows.push(row);
    lats.push(round(northward ? g.la1 + row * g.dj : g.la1 - row * g.dj, 3));
  }
  const lons = [];
  const cols = [];
  for (let i = 0; i < g.ni; i += step) {
    cols.push(i);
    lons.push(round(((g.lo1 + i * g.di) % 360 + 360) % 360, 3));
  }
  const uu = [];
  const vv = [];
  for (const row of rows) {
    for (const col of cols) {
      const idx = row * g.ni + col;
      uu.push(round(u.values[idx], 1));
      vv.push(round(v.values[idx], 1));
    }
  }
  const runTime = new Date(u.referenceTime).toISOString().replace(".000Z", "Z");
  const validTime = new Date(u.referenceTime + u.forecastHours * 3_600_000).toISOString().replace(".000Z", "Z");
  return {
    model: "NOAA GFS 1.0 deg",
    runTime,
    validTime,
    forecastLeadHours: u.forecastHours,
    level: "10 m above ground",
    units: "m/s",
    gridResolution: `${round(g.di * step, 3)} deg global`,
    retrievedAt: new Date(retrievedAt).toISOString(),
    synthetic: false,
    cache: "recorded-gfs",
    live: true,
    source,
    attribution: "NOAA NCEP GFS model output. US public domain. Model wind, not observations.",
    grid: { lats, lons, u: uu, v: vv },
  };
}

function round(value, digits) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
