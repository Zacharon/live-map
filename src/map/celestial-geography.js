/**
 * Reference labels for the 3D globe. Pure data and rules, no Cesium import.
 *
 * Cities: coordinates copied from Natural Earth v5.1.2
 * ne_10m_populated_places_simple (public domain,
 * https://www.naturalearthdata.com/about/terms-of-use/), rounded to 0.001°.
 * Water bodies: hand-placed label anchors for well-known names, for reading the
 * map only. They are not boundaries and say nothing about events.
 *
 * Nothing here is fetched: the labels work offline and send no location anywhere.
 */

export const GEO_LABEL_CREDIT = "Place labels: Natural Earth (public domain), label positions approximate";

/**
 * tier 1: shown from a whole-Earth view; tier 2: continental; tier 3: regional.
 * [name, lon, lat, tier]
 */
const CITY_ROWS = [
  ["Tokyo", 139.749, 35.687, 1], ["New York", -73.996, 40.722, 1], ["Mexico City", -99.133, 19.444, 1],
  ["Mumbai", 72.876, 19.068, 1], ["São Paulo", -46.627, -23.557, 1], ["Delhi", 77.228, 28.672, 1],
  ["Shanghai", 121.435, 31.218, 1], ["Cairo", 31.248, 30.052, 1], ["Beijing", 116.394, 39.902, 1],
  ["Moscow", 37.614, 55.754, 1], ["London", -0.119, 51.502, 1], ["Lagos", 3.39, 6.445, 1],
  ["Jakarta", 106.827, -6.172, 1], ["Los Angeles", -118.232, 34.049, 1], ["Buenos Aires", -58.433, -34.611, 1],
  ["Sydney", 151.213, -33.871, 1], ["Johannesburg", 28.028, -26.168, 1], ["Istanbul", 28.974, 41.018, 1],
  ["Paris", 2.353, 48.858, 2], ["Lima", -77.052, -12.046, 2], ["Tehran", 51.422, 35.674, 2],
  ["Kinshasa", 15.313, -4.328, 2], ["Bogota", -74.085, 4.598, 2], ["Bangkok", 100.515, 13.752, 2],
  ["Seoul", 126.998, 37.568, 2], ["Chicago", -87.635, 41.848, 2], ["Nairobi", 36.815, -1.281, 2],
  ["Singapore", 103.854, 1.295, 2], ["Riyadh", 46.72, 24.634, 2], ["Madrid", -3.685, 40.402, 2],
  ["Rome", 12.481, 41.898, 2], ["Berlin", 13.4, 52.524, 2], ["Toronto", -79.389, 43.665, 2],
  ["Karachi", 66.988, 24.872, 2], ["Manila", 120.98, 14.606, 2], ["Santiago", -70.651, -33.44, 2],
  ["Algiers", 3.049, 36.765, 2], ["Addis Ababa", 38.698, 9.035, 2], ["Perth", 115.838, -31.953, 2],
  ["Auckland", 174.763, -36.848, 2], ["Anchorage", -149.887, 61.214, 2], ["Honolulu", -157.858, 21.303, 2],
  ["Novosibirsk", 82.958, 55.032, 2], ["Dhaka", 90.407, 23.725, 2], ["Washington, D.C.", -77.011, 38.901, 2],
  ["Reykjavík", -21.937, 64.143, 2], ["Cape Town", 18.433, -33.918, 2], ["Dakar", -17.475, 14.718, 2],
  ["Rio de Janeiro", -43.212, -22.907, 3], ["Hong Kong", 114.183, 22.307, 3], ["Melbourne", 144.973, -37.818, 3],
  ["Vancouver", -123.124, 49.275, 3], ["Casablanca", -7.618, 33.602, 3], ["Lisbon", -9.147, 38.725, 3],
  ["Athens", 23.731, 37.985, 3], ["Kyiv", 30.515, 50.435, 3], ["Stockholm", 18.066, 59.324, 3],
  ["Miami", -80.226, 25.79, 3], ["Denver", -104.986, 39.741, 3], ["Houston", -95.348, 29.741, 3],
  ["Ulaanbaatar", 106.915, 47.919, 3], ["Hanoi", 105.848, 21.035, 3], ["Taipei", 121.568, 25.036, 3],
  ["Caracas", -66.919, 10.503, 3], ["Havana", -82.366, 23.134, 3], ["Luanda", 13.232, -8.836, 3],
  ["Khartoum", 32.532, 15.59, 3], ["Baghdad", 44.392, 33.341, 3], ["Tashkent", 69.269, 41.304, 3],
  ["Almaty", 76.913, 43.327, 3], ["Vladivostok", 131.91, 43.13, 3], ["Yakutsk", 129.735, 62.035, 3],
  ["Darwin", 130.85, -12.425, 3], ["Suva", 178.442, -18.133, 3], ["Quito", -78.502, -0.213, 3],
  ["La Paz", -68.152, -16.496, 3], ["Montevideo", -56.187, -34.905, 3], ["Brasília", -47.918, -15.781, 3],
  ["Manaus", -60.002, -3.098, 3], ["Kolkata", 88.369, 22.57, 3], ["Seattle", -122.315, 47.6, 3],
  ["San Francisco", -122.4, 37.784, 3], ["Montréal", -73.585, 45.502, 3], ["Warsaw", 21.005, 52.231, 3],
  ["Dubai", 55.287, 25.215, 3], ["Accra", -0.219, 5.552, 3], ["Dar es Salaam", 39.266, -6.798, 3],
  ["Antananarivo", 47.515, -18.915, 3], ["Colombo", 79.858, 6.932, 3], ["Kabul", 69.181, 34.519, 3],
];

/** [name, lon, lat, tier]. Oceans are tier 1, seas tier 2. */
const WATER_ROWS = [
  ["Pacific Ocean", -150, 5, 1], ["Pacific Ocean", 165, 20, 1], ["Atlantic Ocean", -38, 28, 1],
  ["Atlantic Ocean", -18, -22, 1], ["Indian Ocean", 78, -22, 1], ["Southern Ocean", 40, -60, 1],
  ["Arctic Ocean", 0, 84, 1], ["Mediterranean Sea", 18, 35, 2], ["Caribbean Sea", -75, 15, 2],
  ["Gulf of Mexico", -90.5, 25.5, 2], ["Arabian Sea", 64, 15, 2], ["Bay of Bengal", 88, 15, 2],
  ["South China Sea", 114, 13, 2], ["Philippine Sea", 133, 20, 2], ["Coral Sea", 155, -18, 2],
  ["Tasman Sea", 161, -39, 2], ["Bering Sea", -178, 58, 2], ["Sea of Japan", 135, 40, 2],
  ["Black Sea", 34.5, 43.3, 2], ["Caspian Sea", 50.5, 41.8, 2], ["Red Sea", 38.5, 20.5, 2],
  ["North Sea", 3.5, 56, 2], ["Baltic Sea", 19.5, 57.5, 2], ["Gulf of Guinea", 3, 1.5, 2],
  ["Hudson Bay", -85.5, 59.5, 2], ["Sea of Okhotsk", 148, 54, 2], ["Persian Gulf", 51.5, 27, 2],
];

function rows(list, kind) {
  return list.map(([name, lon, lat, tier], index) => ({ id: `${kind}:${index}`, name, lon, lat, tier, kind }));
}

export const GEO_CITIES = Object.freeze(rows(CITY_ROWS, "city"));
export const GEO_WATER = Object.freeze(rows(WATER_ROWS, "water"));

/**
 * Camera-height bands (metres above the ellipsoid) beyond which each tier is
 * hidden. A whole-Earth view keeps about twenty cities and the ocean names, so
 * the globe stays readable instead of carpeted with text.
 */
export const GEO_LABEL_RANGES = Object.freeze({
  city: { 1: 26_000_000, 2: 9_500_000, 3: 4_200_000 },
  water: { 1: 40_000_000, 2: 9_000_000 },
});

export function labelMaxHeight(label) {
  return GEO_LABEL_RANGES[label.kind]?.[label.tier] ?? 0;
}

/** Labels a camera at `height` metres would show, before horizon and overlap culling. */
export function labelsForHeight(height, labels = [...GEO_CITIES, ...GEO_WATER]) {
  if (!Number.isFinite(height) || height <= 0) return [];
  return labels.filter((label) => height <= labelMaxHeight(label));
}

/** Ocean names are set in spaced capitals, like a printed atlas. */
export function waterLabelText(name) {
  return String(name).toUpperCase().split("").join(" ");
}

/**
 * Greedy screen-space declutter: higher tiers win, then earlier rows.
 * `boxes` are {id, tier, x, y, w, h} in pixels; returns the ids to show.
 */
export function declutter(boxes, padding = 6) {
  const placed = [];
  const shown = new Set();
  for (const box of [...boxes].sort((a, b) => a.tier - b.tier)) {
    const rect = { left: box.x - box.w / 2 - padding, right: box.x + box.w / 2 + padding, top: box.y - box.h / 2 - padding, bottom: box.y + box.h / 2 + padding };
    if (placed.some((other) => rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top)) continue;
    placed.push(rect);
    shown.add(box.id);
  }
  return shown;
}
