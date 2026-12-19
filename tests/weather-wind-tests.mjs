import assert from "node:assert/strict";
import test from "node:test";
import { decodeGrib2, isWind10m, windFieldFromGrib } from "../src/weather/grib2.js";
import { checkWindField, createGridSampler, describeWind, screenVelocity } from "../src/weather/wind-grid.js";
import { validateWindField } from "../src/map/wind-field.js";

// Real GFS bytes: NOMADS grib filter, run 2026-12-16 12Z, f009, UGRD+VGRD 10 m, 1.0 deg,
// subregion 46-52N 10-2W (Bay of Biscay). NOMADS packs this subset with simple packing (5.0)
// scanning northward. The same points from the full global file (complex packing 5.3,
// scanning southward) decoded identically: 126 of 126 values, max difference 0.
const GFS_SUBSET_BASE64 = "R1JJQgAAAAIAAAAAAAABAgAAABUBAAcAAAIBAQfqDBAMAAAAAQAAAEgDAAAAAD8AAAAABgAAAAAAAAAAAAAAAAAAAAAAAAkAAAAHAAAAAP////8CveeAFNyTgDADGXUAFValgAAPQkAAD0JAQAAAACIEAAAAAAICAgBgAAAAAQAAAAlnAAAAAAr/AAAAAAAAAAAVBQAAAD8AAEJw98AAAAACCgAAAAAGBv8AAABUB53fWGpWgKELYp3Zbbj2JoUjxk5gpbIbTqN2mAhuKh5P9dKwuWTIyhN5m/XhzMysm5aKm1pHbaAz99sizK4q6SQlIgmyXAAd7hv5sBSG0Qw3Nzc3R1JJQgAAAAIAAAAAAAABCgAAABUBAAcAAAIBAQfqDBAMAAAAAQAAAEgDAAAAAD8AAAAABgAAAAAAAAAAAAAAAAAAAAAAAAkAAAAHAAAAAP////8CveeAFNyTgDADGXUAFValgAAPQkAAD0JAQAAAACIEAAAAAAIDAgBgAAAAAQAAAAlnAAAAAAr/AAAAAAAAAAAVBQAAAD8AAMQUdRQAAAACCwAAAAAGBv8AAABcB0QFaJSc4xAqkqnqWWopGhZjbo/LwLULK+3psJSgZgxJqj0DGdpIx1jF0gFkPibQMQg5yx5e2zRLpyE0mnABRSXcLXotJTGx9W6B3ftnZfCOBbWGCLCX8Dc3Nzc=";
const bytes = () => new Uint8Array(Buffer.from(GFS_SUBSET_BASE64, "base64"));

test("GRIB2 decoding reads grid, time, level and values", () => {
  const messages = decodeGrib2(bytes());
  assert.equal(messages.length, 2);
  const [u, v] = messages;
  assert.ok(isWind10m(u, "u") && isWind10m(v, "v"));
  assert.equal(u.packing, "5.0");
  assert.equal(new Date(u.referenceTime).toISOString(), "2026-12-16T12:00:00.000Z");
  assert.equal(u.forecastHours, 9);
  assert.deepEqual({ ni: u.grid.ni, nj: u.grid.nj, la1: u.grid.la1, lo1: u.grid.lo1, la2: u.grid.la2, lo2: u.grid.lo2, scanMode: u.grid.scanMode }, { ni: 9, nj: 7, la1: 46, lo1: 350, la2: 52, lo2: 358, scanMode: 64 });
  // First row is 46N (northward scan), 10W..2W.
  assert.deepEqual(Array.from(u.values.slice(0, 3), (x) => Number(x.toFixed(3))), [6.912, 5.612, 5.982]);
  assert.deepEqual(Array.from(v.values.slice(0, 3), (x) => Number(x.toFixed(3))), [-0.498, -2.478, -2.968]);
});

test("the compact field is oriented north to south with lons east from 0", () => {
  const field = windFieldFromGrib(decodeGrib2(bytes()), { retrievedAt: Date.parse("2026-12-16T20:00:00Z"), source: "fixture" });
  assert.deepEqual(field.grid.lats, [52, 51, 50, 49, 48, 47, 46]);
  assert.deepEqual(field.grid.lons, [350, 351, 352, 353, 354, 355, 356, 357, 358]);
  assert.equal(field.runTime, "2026-12-16T12:00:00Z");
  assert.equal(field.validTime, "2026-12-16T21:00:00Z");
  assert.equal(field.forecastLeadHours, 9);
  // 52N 10W and 46N 2W, cross-checked against the global complex-packed file.
  assert.deepEqual([field.grid.u[0], field.grid.v[0]], [2.1, 3.7]);
  assert.deepEqual([field.grid.u.at(-1), field.grid.v.at(-1)], [9.3, 1.2]);
  // The 46N row moved to the bottom: its first value is the decoded first value.
  assert.equal(field.grid.u[6 * 9], 6.9);
  assert.equal(validateWindField(field).valid, true, "passes the shared wind-field.js validation");
  assert.equal(checkWindField(field).valid, true);
  assert.equal(field.synthetic, false);
});

test("decoder refuses input it does not understand", () => {
  assert.throws(() => decodeGrib2(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])), /Not a GRIB/);
  const truncated = bytes().slice(0, 200);
  assert.throws(() => decodeGrib2(truncated), /truncated/);
  const onlyU = decodeGrib2(bytes()).slice(0, 1);
  assert.throws(() => windFieldFromGrib(onlyU), /no 10 m UGRD\/VGRD pair/);
});

test("u/v direction: u is eastward, v is northward, direction is where the wind comes from", () => {
  assert.equal(describeWind(10, 0).fromCompass, "W", "u>0 blows toward the east, so it comes from the west");
  assert.equal(describeWind(-10, 0).fromCompass, "E");
  assert.equal(describeWind(0, 10).fromCompass, "S", "v>0 blows toward the north, so it comes from the south");
  assert.equal(describeWind(0, -10).fromCompass, "N");
  assert.equal(Math.round(describeWind(-5, -5).fromDeg), 45, "toward the south-west means from the north-east");
  assert.equal(describeWind(3, 4).speed, 5);
  // Screen space: east is +x, north is -y.
  const east = screenVelocity(10, 0, 0);
  assert.ok(east.dx > 0 && Math.abs(east.dy) < 1e-9);
  const north = screenVelocity(0, 10, 0);
  assert.ok(north.dy < 0 && Math.abs(north.dx) < 1e-9);
  assert.ok(screenVelocity(10, 0, 60).dx > east.dx * 1.9, "Mercator stretches toward the poles");
});

function globalField(fn) {
  const lats = [];
  const lons = [];
  for (let lat = 90; lat >= -90; lat -= 2) lats.push(lat);
  for (let lon = 0; lon < 360; lon += 2) lons.push(lon);
  const u = [];
  const v = [];
  for (const lat of lats) for (const lon of lons) {
    const [uu, vv] = fn(lat, lon);
    u.push(uu);
    v.push(vv);
  }
  return { model: "test", runTime: "2026-12-16T12:00:00Z", validTime: "2026-12-16T12:00:00Z", forecastLeadHours: 0, level: "10 m", units: "m/s", cache: "recorded-gfs", grid: { lats, lons, u, v } };
}

test("bilinear sampling matches grid nodes, interpolates between them and wraps the dateline", () => {
  const field = globalField((lat, lon) => [lon / 10, lat / 10]);
  const sample = createGridSampler(field);
  assert.deepEqual(sample(10, 20), { u: 2, v: 1 });
  const mid = sample(11, 21);
  assert.ok(Math.abs(mid.u - 2.1) < 1e-9 && Math.abs(mid.v - 1.1) < 1e-9);
  // -170 is 190 east.
  assert.ok(Math.abs(sample(0, -170).u - 19) < 1e-9);
  // Between 358 and 0 (=360) the sampler wraps to the first column.
  const wrap = sample(0, 359);
  assert.ok(Math.abs(wrap.u - (35.8 + 0) / 2) < 1e-9, "interpolates 358 with 0 across the seam");
  assert.equal(sample(91, 0), null);
  assert.deepEqual(sample(-90, 0), { u: 0, v: -9 });
});

test("validation is shared with wind-field.js and rejects malformed or synthetic-cache fields", () => {
  const field = globalField(() => [1, 1]);
  assert.equal(checkWindField(field).valid, true);
  assert.equal(checkWindField({ ...field, validTime: undefined }).valid, false);
  assert.match(checkWindField({ ...field, grid: { ...field.grid, u: field.grid.u.slice(1) } }).errors.join(), /u\/v length/);
  assert.match(checkWindField({ ...field, cache: "synthetic" }).errors.join(), /recorded field cannot use the synthetic cache/);
  assert.match(checkWindField({ ...field, grid: { ...field.grid, lons: [0, 2, 5, ...field.grid.lons.slice(3)] } }).errors.join(), /evenly spaced/);
});

function gribSection(num, payloadLen, fill) {
  const buf = new Uint8Array(5 + payloadLen);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, buf.length, false);
  buf[4] = num;
  if (fill) fill(dv, buf);
  return buf;
}

function gribMessage(sections) {
  const total = 16 + sections.reduce((sum, s) => sum + s.length, 0) + 4;
  const out = new Uint8Array(total);
  out.set([0x47, 0x52, 0x49, 0x42, 0, 0, 0, 2], 0);
  new DataView(out.buffer).setUint32(12, total, false);
  let p = 16;
  for (const s of sections) {
    out.set(s, p);
    p += s.length;
  }
  out.set([0x37, 0x37, 0x37, 0x37], p);
  return out;
}

function validSec3(ni = 2, nj = 2, basicAngle = 0, subdivisions = 0) {
  return gribSection(3, 67, (dv) => {
    dv.setUint16(12, 0, false);
    dv.setUint32(30, ni, false);
    dv.setUint32(34, nj, false);
    dv.setUint32(38, basicAngle, false);
    dv.setUint32(42, subdivisions, false);
    dv.setUint32(63, 1_000_000, false);
    dv.setUint32(67, 1_000_000, false);
  });
}

test("GRIB2 decoder enforces section lengths, allocation caps, subdivisions, order and section 7 bounds", () => {
  // Truncated sections 1, 3, 4, 5, 6
  assert.throws(() => decodeGrib2(gribMessage([gribSection(1, 5)])), /section 1 is truncated/);
  assert.throws(() => decodeGrib2(gribMessage([gribSection(3, 20)])), /template 3\.0 is truncated/);
  assert.throws(() => decodeGrib2(gribMessage([gribSection(4, 10)])), /template 4\.0 is truncated/);
  assert.throws(() => decodeGrib2(gribMessage([gribSection(5, 10)])), /section 5 is truncated/);
  assert.throws(() => decodeGrib2(gribMessage([gribSection(6, 0)])), /section 6 is truncated/);

  // subdivisions === 0 with non-zero basicAngle
  assert.throws(() => decodeGrib2(gribMessage([validSec3(2, 2, 1, 0)])), /subdivisions cannot be zero/);

  // Simple packing point count cap
  const bigSimple = gribSection(5, 16, (dv) => {
    dv.setUint32(5, 5_000_000, false);
    dv.setUint16(9, 0, false);
  });
  assert.throws(() => decodeGrib2(gribMessage([validSec3(2, 2), bigSimple, gribSection(7, 4)])), /exceeds limit/);

  // Complex packing group count cap and spatial differencing order > 2
  const bigGroups = gribSection(5, 44, (dv, buf) => {
    dv.setUint32(5, 4, false);
    dv.setUint16(9, 3, false);
    dv.setUint32(31, 5_000_000, false);
    buf[47] = 1;
  });
  assert.throws(() => decodeGrib2(gribMessage([validSec3(2, 2), bigGroups, gribSection(7, 4)])), /group count .* exceeds limit/);

  const badOrder = gribSection(5, 44, (dv, buf) => {
    dv.setUint32(5, 4, false);
    dv.setUint16(9, 3, false);
    dv.setUint32(31, 1, false);
    buf[47] = 5;
    buf[48] = 1;
  });
  assert.throws(() => decodeGrib2(gribMessage([validSec3(2, 2), badOrder, gribSection(7, 4)])), /spatial differencing order 5 is not supported/);

  // Truncated section 7 must not read into trailing bytes (like the '7777' end marker)
  const simple4 = gribSection(5, 16, (dv, buf) => {
    dv.setUint32(5, 4, false);
    dv.setUint16(9, 0, false);
    buf[19] = 8; // 4 points * 8 bits = 4 bytes required
  });
  assert.throws(() => decodeGrib2(gribMessage([validSec3(2, 2), simple4, gribSection(7, 2)])), /data section ended early/);
});
