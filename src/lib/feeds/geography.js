export const RAD = Math.PI / 180;
export const wrap = (x) => ((((x + 180) % 360) + 360) % 360) - 180;
export function distance([x, y], [a, b]) {
  const h =
    Math.sin(((y - b) * RAD) / 2) ** 2 +
    Math.cos(y * RAD) * Math.cos(b * RAD) * Math.sin(((x - a) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
function vector([x, y]) {
  return [Math.cos(y * RAD) * Math.cos(x * RAD), Math.cos(y * RAD) * Math.sin(x * RAD), Math.sin(y * RAD)];
}
export function arc(start, end, steps = 96) {
  const a = vector(start),
    b = vector(end),
    angle = distance(start, end) / 6371;
  if (angle < 1e-7) return [start, end];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const [x, y, z] = a.map((v, j) => v * Math.sin((1 - t) * angle) + b[j] * Math.sin(t * angle));
    return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
  });
}
export function offset([x, y], km, direction) {
  const a = km / 6371,
    f = y * RAD,
    b = direction * RAD;
  const lat = Math.asin(Math.sin(f) * Math.cos(a) + Math.cos(f) * Math.sin(a) * Math.cos(b));
  const lon = Math.atan2(Math.sin(b) * Math.sin(a) * Math.cos(f), Math.cos(a) - Math.sin(f) * Math.sin(lat));
  return [wrap(x + lon / RAD), lat / RAD];
}
export const circle = (p, km) => Array.from({ length: 73 }, (_, i) => offset(p, km, 5 * i));
