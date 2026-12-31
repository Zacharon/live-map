function collectCoordinatePairs(value, output = []) {
  if (!Array.isArray(value)) return output;
  if (
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    Math.abs(value[0]) <= 180 &&
    Math.abs(value[1]) <= 90
  ) {
    output.push(value);
    return output;
  }
  value.forEach((item) => collectCoordinatePairs(item, output));
  return output;
}

/** The mean of every coordinate pair in a GeoJSON geometry, or null when it has none. */
export function averagePoint(geometry, method) {
  const pairs = collectCoordinatePairs(geometry?.coordinates || []);
  if (!pairs.length) return null;
  const mean = (index) => pairs.reduce((sum, pair) => sum + pair[index], 0) / pairs.length;
  return { longitude: mean(0), latitude: mean(1), method: pairs.length === 1 ? "provider point" : method };
}
