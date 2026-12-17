// Forecast variables shared by the server (which fields to cut from GFS) and the browser
// (labels, units, colour scales). Pure data and pure functions: no DOM, no network.
//
// Colour scales are colour-blind safe sequential or diverging ramps: ColorBrewer RdYlBu
// (temperature), YlGnBu and PuBu (moisture, precipitation), viridis (wind, waves) and
// inferno (CAPE). ColorBrewer is Apache-2.0 (Cynthia Brewer); viridis and inferno are CC0
// (Smith and van der Walt). Only the published stop colours are used, no code.

export const FORECAST_API_PATH = "/api/forecast";

/** Forecast hours offered on the time slider: every 3 h to 5 days. */
export const FORECAST_STEPS = Object.freeze(Array.from({ length: 41 }, (_, i) => i * 3));

const TEMPERATURE_RAMP = [[-40, "#313695"], [-28, "#4575b4"], [-16, "#74add1"], [-6, "#abd9e9"], [2, "#e0f3f8"], [10, "#ffffbf"], [17, "#fee090"], [23, "#fdae61"], [29, "#f46d43"], [36, "#d73027"], [45, "#a50026"]];
const VIRIDIS = ["#440154", "#482878", "#3e4989", "#31688e", "#26828e", "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725"];
const WIND_RAMP = [0, 3, 6, 9, 12, 15, 19, 24, 30, 38].map((v, i) => [v, VIRIDIS[i]]);
const WAVE_RAMP = [0, 0.5, 1, 1.5, 2, 3, 4, 5, 7, 9].map((v, i) => [v, VIRIDIS[i]]);
const PRECIP_RAMP = [[0.1, "#bfd3e6"], [0.5, "#9ebcda"], [1, "#8c96c6"], [2, "#6a8bc3"], [4, "#2b74b8"], [8, "#08519c"], [16, "#3f007d"], [32, "#7a0177"]];
const ACCUM_RAMP = [[0.5, "#bfd3e6"], [2, "#9ebcda"], [5, "#8c96c6"], [10, "#6a8bc3"], [20, "#2b74b8"], [40, "#08519c"], [80, "#3f007d"], [150, "#7a0177"]];
const RH_RAMP = [[0, "#ffffd9"], [20, "#edf8b1"], [40, "#c7e9b4"], [55, "#7fcdbb"], [70, "#41b6c4"], [80, "#1d91c0"], [90, "#225ea8"], [100, "#0c2c84"]];
const CAPE_RAMP = [[100, "#fcffa4"], [250, "#f7d13d"], [500, "#fb9b06"], [1000, "#ed6925"], [1500, "#cf4446"], [2000, "#a52c60"], [3000, "#781c6d"], [4500, "#4a0c6b"]];
// Cloud: transparent clear sky to an opaque grey. The grey is chosen per theme (see cloudColor).
const CLOUD_RAMP = [[0, "#000000"], [100, "#000000"]];
const PRESSURE_RAMP = [[960, "#2b74b8"], [1013, "#e0f3f8"], [1050, "#d73027"]];

/**
 * Each variable: GRIB match for the AWS .idx inventory (`idx`) and the decoded message (`grib`),
 * conversion from GRIB units to the base unit, the colour ramp in base units and how to show it.
 * `below` marks values under the first stop as transparent (no rain is not light rain).
 */
export const FORECAST_VARIABLES = Object.freeze([
  { id: "temp", label: "Temperature at 2 m", short: "Temperature", base: "C", kind: "temperature", ramp: TEMPERATURE_RAMP,
    idx: /:TMP:2 m above ground:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 0, number: 0, surfaceType: 103, surfaceValue: 2 }, convert: (k) => k - 273.15, derived: "GFS TMP at 2 m, converted from kelvin." },
  { id: "wind", label: "Wind speed at 10 m", short: "Wind", base: "ms", kind: "speed", ramp: WIND_RAMP,
    idx: /:UGRD:10 m above ground:(?:anl|\d+ hour fcst):/, pair: /:VGRD:10 m above ground:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 2, number: 2, surfaceType: 103, surfaceValue: 10 }, convert: (x) => x, derived: "Speed from the GFS 10 m U and V components (sqrt(u² + v²))." },
  { id: "gust", label: "Wind gust at the surface", short: "Gust", base: "ms", kind: "speed", ramp: WIND_RAMP,
    idx: /:GUST:surface:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 2, number: 22, surfaceType: 1 }, convert: (x) => x, derived: "GFS GUST at the surface." },
  { id: "precip", label: "Precipitation rate", short: "Precip rate", base: "mmh", kind: "precip", ramp: PRECIP_RAMP, below: true,
    idx: /:PRATE:surface:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 1, number: 7, surfaceType: 1, productTemplate: 0 }, convert: (x) => x * 3600, derived: "GFS PRATE at the valid time (instantaneous), kg m⁻² s⁻¹ × 3600 = mm/h." },
  { id: "accum", label: "Precipitation since the run started", short: "Precip total", base: "mm", kind: "accum", ramp: ACCUM_RAMP, below: true, needsLead: true,
    idx: /:APCP:surface:0-\d+ (?:hour|day) acc fcst:/, grib: { discipline: 0, category: 1, number: 8, surfaceType: 1, productTemplate: 8 }, convert: (x) => x, derived: "GFS APCP accumulated from the run start to the valid time, kg m⁻² = mm." },
  { id: "cloud", label: "Total cloud cover", short: "Cloud", base: "pct", kind: "cloud", ramp: CLOUD_RAMP,
    idx: /:TCDC:entire atmosphere:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 6, number: 1, surfaceType: 10, productTemplate: 0 }, convert: (x) => x, derived: "GFS TCDC for the entire atmosphere at the valid time." },
  { id: "pressure", label: "Sea-level pressure", short: "Pressure", base: "hPa", kind: "pressure", ramp: PRESSURE_RAMP, contours: 4,
    idx: /:PRMSL:mean sea level:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 3, number: 1, surfaceType: 101 }, convert: (pa) => pa / 100, derived: "GFS PRMSL, pascals ÷ 100 = hPa. Isobars every 4 hPa." },
  { id: "rh", label: "Relative humidity at 2 m", short: "Humidity", base: "pct", kind: "humidity", ramp: RH_RAMP,
    idx: /:RH:2 m above ground:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 1, number: 1, surfaceType: 103, surfaceValue: 2 }, convert: (x) => x, derived: "GFS RH at 2 m." },
  { id: "cape", label: "CAPE (surface-based)", short: "CAPE", base: "jkg", kind: "cape", ramp: CAPE_RAMP, below: true,
    idx: /:CAPE:surface:(?:anl|\d+ hour fcst):/, grib: { discipline: 0, category: 7, number: 6, surfaceType: 1 }, convert: (x) => x, derived: "GFS CAPE at the surface. Instability, not a storm forecast." },
  { id: "waves", label: "Significant wave height", short: "Waves", base: "m", kind: "waves", ramp: WAVE_RAMP, wave: true,
    grib: { discipline: 10, category: 0, number: 3, surfaceType: 1 }, convert: (x) => x, derived: "GFS-Wave (WAVEWATCH III) HTSGW from the 0.25° global grid, every 4th point kept (1°). Land and sea ice have no value." },
]);

export function forecastVariable(id) {
  return FORECAST_VARIABLES.find((v) => v.id === id) || null;
}

export function matchesGrib(message, spec) {
  return Object.entries(spec).every(([key, value]) => message[key] === value);
}

// ---------- units ----------

const UNITS = {
  C: { metric: { label: "°C", to: (c) => c, digits: 0 }, us: { label: "°F", to: (c) => (c * 9) / 5 + 32, digits: 0 } },
  ms: { metric: { label: "km/h", to: (v) => v * 3.6, digits: 0 }, us: { label: "mph", to: (v) => v * 2.236936, digits: 0 } },
  mmh: { metric: { label: "mm/h", to: (v) => v, digits: 1 }, us: { label: "in/h", to: (v) => v / 25.4, digits: 2 } },
  mm: { metric: { label: "mm", to: (v) => v, digits: 1 }, us: { label: "in", to: (v) => v / 25.4, digits: 2 } },
  pct: { metric: { label: "%", to: (v) => v, digits: 0 }, us: { label: "%", to: (v) => v, digits: 0 } },
  hPa: { metric: { label: "hPa", to: (v) => v, digits: 0 }, us: { label: "inHg", to: (v) => v * 0.0295300, digits: 2 } },
  jkg: { metric: { label: "J/kg", to: (v) => v, digits: 0 }, us: { label: "J/kg", to: (v) => v, digits: 0 } },
  m: { metric: { label: "m", to: (v) => v, digits: 1 }, us: { label: "ft", to: (v) => v * 3.28084, digits: 0 } },
};

export function unitFor(base, system = "metric") {
  return (UNITS[base] || UNITS.pct)[system === "us" ? "us" : "metric"];
}

/** A base-unit value as text in the chosen system, e.g. "21 °C" or "70 °F". */
export function formatValue(value, base, system = "metric") {
  if (value == null || !Number.isFinite(value)) return "no value";
  const unit = unitFor(base, system);
  const shown = unit.to(value);
  const text = shown.toFixed(unit.digits);
  return `${text === "-0" ? "0" : text} ${unit.label}`;
}

// ---------- colour ----------

function hexRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Grey for cloud that stands out on the theme's basemap: dark on the light theme, light on the dark one. */
export function cloudColor(theme) {
  return theme === "light" ? [72, 84, 98] : [228, 233, 240];
}

/**
 * A 256-entry RGBA lookup table over [min, max] of the ramp, in base units.
 * Index 0 is reserved for "transparent" (missing, or below the first stop where `below` is set).
 */
export function buildLut(variable, theme = "sensor") {
  const ramp = variable.ramp;
  const min = ramp[0][0];
  const max = ramp.at(-1)[0];
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 1; i < 256; i += 1) {
    const value = min + ((i - 1) / 254) * (max - min);
    let rgb;
    let alpha = 255;
    if (variable.kind === "cloud") {
      rgb = cloudColor(theme);
      // Clear sky shows nothing; overcast is mostly opaque.
      alpha = Math.round(Math.max(0, Math.min(1, (value - 10) / 90)) * 230);
    } else {
      let k = 0;
      while (k < ramp.length - 2 && value > ramp[k + 1][0]) k += 1;
      const [v0, c0] = ramp[k];
      const [v1, c1] = ramp[k + 1];
      const f = v1 === v0 ? 0 : Math.max(0, Math.min(1, (value - v0) / (v1 - v0)));
      const a = hexRgb(c0);
      const b = hexRgb(c1);
      rgb = a.map((x, j) => Math.round(x + (b[j] - x) * f));
    }
    lut.set([rgb[0], rgb[1], rgb[2], alpha], i * 4);
  }
  return { lut, min, max };
}

/** LUT index for a value: 0 is transparent. */
export function lutIndex(value, variable, min, max) {
  if (!Number.isFinite(value)) return 0;
  if (variable.below && value < min) return 0;
  const f = (value - min) / (max - min);
  return 1 + Math.round(Math.max(0, Math.min(1, f)) * 254);
}

/** CSS gradient stops for the legend, in base units. */
export function legendStops(variable, theme = "sensor") {
  if (variable.kind === "cloud") {
    const [r, g, b] = cloudColor(theme);
    return [[0, `rgba(${r},${g},${b},0)`], [50, `rgba(${r},${g},${b},0.45)`], [100, `rgba(${r},${g},${b},0.9)`]];
  }
  return variable.ramp;
}
