import { coordinate } from "./index.js";
import { publishers } from "./catalog.js";
import { parseFeedItems } from "../../data/providers/rss-feed.js";
import { clusterFirmsRows, normalizeFirmsRow, parseCsv } from "../../data/providers/firms.js";
import { safeSourceUrl } from "../../sources/source-url.js";
import { AIRPORTS } from "../../data/airports.js";

function requireFormat(ok) {
  if (!ok) throw Error("Unexpected provider format");
}
function cloud(name, entity) {
  return (xml) => {
    requireFormat(/<(rss|feed)\b/i.test(xml));
    return parseFeedItems(xml)
      .slice(0, 60)
      .map((item) => ({
        id: name + ":" + (item.guid || item.title),
        sourceName: name,
        sourceUrl: safeSourceUrl(item.link),
        title: item.title,
        category: "infrastructure",
        entities: [entity],
        geographic: false,
        startedAt: item.publishedAt,
        status: /\b(resolved|restored)\b/i.test(item.title) ? "resolved" : "reported",
      }))
      .filter((row) => row.title && row.sourceUrl && Number.isFinite(Date.parse(row.startedAt)));
  };
}
function airport(xml) {
  requireFormat(xml.includes("<AIRPORT_STATUS_INFORMATION>"));
  const value = (s, tag) => s.match(new RegExp("<" + tag + ">([^<]+)</" + tag + ">", "i"))?.[1]?.trim();
  const time = Date.parse(value(xml, "Update_Time"));
  requireFormat(Number.isFinite(time));
  const stops = Array.from(
    xml.matchAll(/<Ground_Stop_List>([\s\S]*?)<\/Ground_Stop_List>/gi),
    (m) => m[1],
  ).join("");
  return Array.from(stops.matchAll(/<Program>([\s\S]*?)<\/Program>/gi), (m) => {
    const code = value(m[1], "ARPT"),
      a = AIRPORTS.find((item) => item.iata === code);
    return {
      id: "faa-stop-" + code,
      sourceName: "FAA NAS Status",
      category: "airspace",
      startedAt: time,
      title: "Ground stop · " + code + " · " + (value(m[1], "Reason") || "Reason unavailable"),
      sourceUrl: "https://nasstatus.faa.gov/",
      latitude: a?.latitude,
      longitude: a?.longitude,
      entities: [code],
      metadata: { airport: code, window: value(m[1], "End_Time") || null },
    };
  }).filter((r) => /^[A-Z]{3}$/.test(r.metadata.airport));
}
function gst(text) {
  const items = JSON.parse(text);
  requireFormat(Array.isArray(items));
  return items
    .filter((i) => i?.gstID && Number.isFinite(Date.parse(i.startTime)))
    .slice(-100)
    .map((i) => ({
      id: "gst-" + i.gstID,
      category: "space-weather",
      title: "Geomagnetic storm · " + i.gstID,
      startedAt: i.startTime,
      sourceName: "NASA DONKI",
      sourceUrl: safeSourceUrl(i.link) || "https://kauai.ccmc.gsfc.nasa.gov/DONKI/",
      geographic: false,
    }));
}
function fires(text) {
  requireFormat(/^latitude,longitude,/i.test(text));
  const rows = parseCsv(text).filter((row) => row.latitude && row.longitude && row.acq_date && row.acq_time);
  return clusterFirmsRows(rows, 120)
    .map((row) => normalizeFirmsRow(row).event)
    .filter(Boolean);
}
function headlines(xml) {
  requireFormat(/<rss\b/i.test(xml));
  return parseFeedItems(xml)
    .slice(0, 50)
    .flatMap((item) => {
      const link = safeSourceUrl(item.link);
      if (!link || !item.title || !Number.isFinite(Date.parse(item.publishedAt))) return [];
      const redirect = new URL(link);
      const sourceUrl = safeSourceUrl(
        redirect.hostname === "www.bing.com" ? redirect.searchParams.get("url") : link,
      );
      if (!sourceUrl || !sourceUrl.startsWith("https://")) return [];
      return [
        {
          id: "story:" + sourceUrl,
          sourceName: new URL(sourceUrl).hostname.replace(/^www\./, ""),
          category: "news",
          startedAt: item.publishedAt,
          sourceUrl,
          title: item.title,
          geographic: false,
        },
      ];
    });
}
// These topics are identical for everyone. Never construct a query from a user or a profile.
export const historyGroups = ["principal-news", "office-news", "principal-press"];
export const sources = {
  "principal-news": [
    "https://www.bing.com/news/search?q=%22Principal%20Financial%22&format=rss",
    headlines,
    1800,
  ],
  "office-news": [
    "https://www.bing.com/news/search?q=%22Microsoft%20365%22%20outage&format=rss",
    headlines,
    1800,
  ],
  "principal-press": [
    "https://feeds.finance.yahoo.com/rss/2.0/headline?s=PFG&region=US&lang=en-US",
    headlines,
    1800,
  ],
  faa: ["https://nasstatus.faa.gov/api/airport-status-information", airport, 120],
  donki: ["https://api.nasa.gov/DONKI/GST?api_key=DEMO_KEY", gst, 3600],
  "firms-open": [
    "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv",
    fires,
    1800,
    12582912,
  ],
  aws: ["https://status.aws.amazon.com/rss/all.rss", cloud("AWS Health", "AWS"), 300],
  azure: ["https://azure.status.microsoft/en-us/status/feed/", cloud("Azure Status", "Azure"), 300],
  gcp: ["https://status.cloud.google.com/feed.atom", cloud("Google Cloud", "GCP"), 300],
};
function bulletinItems(xml) {
  const kinds = new Map(
    Object.entries({
      EQ: "earthquake",
      TC: "storm",
      FL: "flood",
      WF: "wildfire",
      DR: "drought",
      VO: "volcano",
      TS: "tsunami",
    }),
  );
  return Array.from(xml.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi), ([chunk]) => {
    const [item] = parseFeedItems(chunk);
    const value = (tag) =>
      chunk.match(new RegExp("<gdacs:" + tag + ">([^<]+)</gdacs:" + tag + ">", "i"))?.[1]?.trim();
    const type = value("eventtype"),
      id = value("eventid");
    const coords = chunk.match(/<georss:point>\s*([-+\d.]+)\s+([-+\d.]+)\s*<\/georss:point>/i);
    const position = coords && [Number(coords[2]), Number(coords[1])];
    if (!kinds.has(type) || !/^\d+$/.test(id) || value("iscurrent") !== "true" || !coordinate(position))
      return item;
    return {
      ...item,
      location: {
        id: "gdacs-rss:" + type + ":" + id,
        category: kinds.get(type),
        geographic: true,
        longitude: position[0],
        latitude: position[1],
        type: "GDACS bulletin · reported location",
        tags: [value("alertlevel"), id],
      },
    };
  });
}
for (const pub of publishers) {
  const parse = (text) => {
    let items;
    if (pub.id === "federal-register") {
      const body = JSON.parse(text);
      requireFormat(Array.isArray(body.results));
      items = body.results.map((i) => ({
        link: i?.html_url,
        title: i?.title,
        publishedAt: i?.publication_date,
      }));
    } else {
      requireFormat(/<(rss|feed)\b/i.test(text));
      items = pub.id === "gdacs-bulletins" ? bulletinItems(text) : parseFeedItems(text);
    }
    const rows = items.slice(0, 250).flatMap((item) => {
      const sourceUrl = safeSourceUrl(
        pub.id === "nws-bulletins" && item.link?.startsWith("www.wpc.ncep.noaa.gov/")
          ? "https://" + item.link
          : item.link,
      );
      const dateOnly = typeof item.publishedAt === "string" && !item.publishedAt.includes(":");
      const time = Date.parse(dateOnly ? item.publishedAt + " UTC" : item.publishedAt);
      if (!sourceUrl || !Number.isFinite(time) || typeof item.title !== "string" || !item.title.trim())
        return [];
      return [
        {
          id: pub.id + ":" + sourceUrl,
          sourceName: pub.name,
          sourceUrl,
          category: pub.topic === "Service status" ? "infrastructure" : "news",
          title: item.title.trim().slice(0, 300),
          startedAt: time,
          dateOnly,
          geographic: false,
          entities: [pub.name, pub.topic],
          ...item.location,
        },
      ];
    });
    requireFormat(!items.length || rows.length);
    return rows;
  };
  sources[pub.id] = [pub.url, parse, pub.minutes * 60, 1048576];
  if (pub.id !== "gdacs-bulletins") historyGroups.push(pub.id);
}
function satnogs(text) {
  const rows = JSON.parse(text);
  requireFormat(Array.isArray(rows) && rows.length <= 12000);
  const lines = [];
  for (const row of rows) {
    if (
      typeof row?.tle0 !== "string" ||
      typeof row.tle1 !== "string" ||
      !/^1 [A-Z0-9]{5}[A-Z ] [^\r\n]*$/.test(row.tle1) ||
      !/^2 [A-Z0-9]{5} [^\r\n]*$/.test(row.tle2)
    )
      continue;
    if (row.tle1.length !== 69 || row.tle2.length !== 69 || row.tle1.slice(2, 7) !== row.tle2.slice(2, 7))
      continue;
    const name = row.tle0
      .replace(/^0 /, "")
      .replace(/[\r\n]/g, " ")
      .trim()
      .slice(0, 96);
    if (name) lines.push(name, row.tle1, row.tle2);
  }
  requireFormat(lines.length > 0);
  return lines.join("\n");
}
sources.satnogs = ["https://db.satnogs.org/api/tle/", satnogs, 7200, 2097152];
export const groups = ["satnogs", "stations", "weather", "gps-ops", "starlink"];
for (const group of groups.filter((id) => id !== "satnogs"))
  sources[group] = [
    "https://celestrak.org/NORAD/elements/gp.php?GROUP=" + group + "&FORMAT=TLE",
    (text) => {
      requireFormat(/^1 [0-9A-Z]{5}/m.test(text) && /^2 [0-9A-Z]{5}/m.test(text));
      return text;
    },
    7200,
    4194304,
  ];

export async function boundedText(response, max = 1048576) {
  if (Number(response.headers.get("content-length")) > max) {
    await response.body?.cancel();
    throw Error("Response exceeds limit");
  }
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw Error("Response exceeds limit");
      }
      out += decoder.decode(value, { stream: true });
    }
    return out + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

export function feedCache(fetcher = fetch, clock = Date.now) {
  const entries = new Map(),
    pending = new Map();
  return function read(id, ttlOverride = 0) {
    if (!Object.hasOwn(sources, id)) throw Error("Unsupported source");
    const [url, parse, seconds, cap] = sources[id];
    const old = entries.get(id),
      now = clock();
    if (old?.next > now) return Promise.resolve({ ...old, cached: true });
    if (pending.has(id)) return pending.get(id);
    const ttl = Math.max(seconds, Math.min(Number(ttlOverride) || 0, 86400)) * 1000;
    const task = (async () => {
      let result,
        retryAt = 0;
      try {
        const res = await fetcher(url, {
          redirect: "error",
          signal: AbortSignal.timeout(id === "satnogs" ? 10000 : 7500),
          headers: {
            "user-agent": "LiveMap/ImpactGlobe",
            ...(old?.modified ? { "if-modified-since": old.modified } : {}),
            ...(old?.etag ? { "if-none-match": old.etag } : {}),
          },
        });
        if ([429, 503].includes(res.status)) {
          const delay = res.headers.get("retry-after");
          retryAt =
            delay && Number.isFinite(Number(delay)) ? now + Number(delay) * 1000 : Date.parse(delay) || 0;
        }
        requireFormat(res.ok || (res.status === 304 && old?.value != null));
        const value = res.status === 304 ? old.value : parse(await boundedText(res, cap));
        result = {
          value,
          etag: res.headers.get("etag") || (res.status === 304 ? old.etag : null),
          modified: res.headers.get("last-modified") || (res.status === 304 ? old.modified : null),
          status: "checked",
          ok: true,
          fetchedAt: now,
          next: now + ttl,
          failures: 0,
          cached: res.status === 304,
        };
      } catch {
        const failures = (old?.failures || 0) + 1;
        const retryBase =
          id === "satnogs" ? Math.max(600000, Math.min(86400, Number(ttlOverride) || 0) * 1000) : ttl;
        const stale = old?.value != null && now - old.fetchedAt < 86400000;
        result = {
          value: stale ? old.value : null,
          status: stale ? "cached" : "unavailable",
          stale,
          ok: false,
          failures,
          next: Math.max(retryAt, now + Math.min(retryBase * 2 ** Math.min(failures - 1, 5), 86400000)),
          fetchedAt: old?.fetchedAt ?? null,
        };
      }
      entries.set(id, result);
      return result;
    })().finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
  };
}
export const readSource = feedCache();
