// Fixed publisher endpoints only. Neither search terms nor profile data belong here.
export const publishers = [
  ["un-news", "UN News", "World", "https://news.un.org/feed/subscribe/en/news/all/rss.xml", 15],
  ["gdacs-bulletins", "GDACS bulletins", "Hazards", "https://www.gdacs.org/xml/rss.xml", 10],
  ["nws-bulletins", "NWS headlines", "Hazards", "https://www.weather.gov/rss_page.php?site_name=nws", 10],
  ["us-dot", "US Department of Transportation", "Travel", "https://www.transportation.gov/rss.xml", 30],
  ["boe-news", "Bank of England", "Economy", "https://www.bankofengland.co.uk/rss/news", 30],
  ["eia-news", "EIA Today in Energy", "Energy", "https://www.eia.gov/rss/todayinenergy.xml", 60],
  [
    "ftc-news",
    "FTC Consumer Protection",
    "Consumer",
    "https://www.ftc.gov/feeds/press-release-consumer-protection.xml",
    30,
  ],
  [
    "fda-recalls",
    "FDA recalls",
    "Consumer",
    "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/recalls/rss.xml",
    30,
  ],
  ["cpsc-recalls", "CPSC recalls", "Consumer", "https://www.cpsc.gov/Newsroom/CPSC-RSS-Feed/Recalls-RSS", 30],
  [
    "federal-register",
    "Federal Register",
    "Government",
    "https://www.federalregister.gov/api/v1/documents.json?per_page=50&order=newest&fields[]=title&fields[]=html_url&fields[]=publication_date&fields[]=document_number",
    60,
  ],
  ["openai-status", "OpenAI", "Service status", "https://status.openai.com/history.atom", 5],
  ["claude-status", "Claude", "Service status", "https://status.claude.com/history.atom", 5],
  ["zoom-status", "Zoom", "Service status", "https://www.zoomstatus.com/history.atom", 5],
  ["netlify-status", "Netlify", "Service status", "https://www.netlifystatus.com/history.atom", 5],
  ["vercel-status", "Vercel", "Service status", "https://www.vercel-status.com/history.atom", 5],
  ["supabase-status", "Supabase", "Service status", "https://status.supabase.com/history.atom", 5],
  [
    "digitalocean-status",
    "DigitalOcean",
    "Service status",
    "https://status.digitalocean.com/history.atom",
    5,
  ],
  ["reddit-status", "Reddit", "Service status", "https://www.redditstatus.com/history.atom", 10],
  ["apple-news", "Apple Newsroom", "Technology", "https://www.apple.com/newsroom/rss-feed.rss", 30],
  ["cloudflare-news", "Cloudflare blog", "Technology", "https://blog.cloudflare.com/rss/", 30],
].map(([id, name, topic, url, minutes]) => ({ id, name, topic, url, minutes }));

export const formats = [
  [
    "Hazards",
    "GeoJSON / JSON",
    "Place, event time, severity when supplied, coordinates or warning area. Quakes include magnitude and depth.",
    "usgs eonet nws-alerts gdacs nhc-current-storms",
  ],
  [
    "Wildfires",
    "CSV",
    "Clustered thermal detections, observation time and location. A detection is not an incident perimeter.",
    "firms-open nasa-firms",
  ],
  ["Travel", "FAA XML", "Airport code, status time, reason and reported end window.", "faa"],
  [
    "Aircraft",
    "ADS-B state",
    "Callsign or identifier, observed position, heading, altitude and speed when supplied.",
    "adsb-lol opensky opensky-network",
  ],
  [
    "Vessels",
    "AIS / GeoJSON",
    "Vessel identifier, observed position, course and speed when supplied.",
    "digitraffic-ais",
  ],
  [
    "Orbit",
    "TLE",
    "Object name, catalog number and calculated position at the selected time.",
    "stations weather gps-ops starlink celestrak satnogs",
  ],
  ["Space weather", "JSON", "Alert or storm ID and event time. No inferred local impact.", "noaa-swpc donki"],
  [
    "Service status",
    "Status API / Atom / RSS",
    "Service, incident title, reported time and original notice. Historical notices may be resolved.",
    "aws azure gcp statuspage",
  ],
  ["Network", "JSON", "Network observation, reporting interval and publisher.", "ripestat"],
  [
    "Advisories",
    "Catalog / JSON",
    "Vendor, product, advisory identifier and publication date. Applicability is unknown.",
    "cisa-kev nvd",
  ],
  [
    "Economy",
    "JSON / filings",
    "Series, issuer or filing title, date and reporting agency.",
    "sec-edgar fred eia",
  ],
  ["World", "Reports / JSON", "Headline, publisher, date and original link.", "reliefweb gdelt"],
  [
    "Bulletins",
    "RSS / Atom",
    "Publisher, title, publication time and source link.",
    "official-rss weather-rss health-rss positive-rss security-rss",
  ],
  [
    "News",
    "RSS",
    "Headline, publisher and publication date. A mention is not proof of impact.",
    "principal-news principal-press office-news",
  ],
  [
    "Community",
    "Public API",
    "Post title, source and timestamp. Unverified public lead.",
    "youtube bluesky mastodon hacker-news wikimedia twitch kick",
  ],
  [
    "Reference",
    "Local geography",
    "Named passage and position. Traffic is unknown without observations.",
    "chokepoints",
  ],
].map(([topic, format, fields, ids]) => ({ topic, format, fields, ids: ids.split(" ") }));

export function sourceInfo(id) {
  const pub = publishers.find((p) => p.id === id);
  const type =
    formats.find((f) => f.ids.includes(id)) ||
    formats.find((f) => f.topic === pub?.topic && pub.topic === "Service status") ||
    formats.find((f) => f.topic === "Bulletins");
  return pub
    ? {
        ...pub,
        format:
          id === "gdacs-bulletins"
            ? "GeoRSS"
            : id === "federal-register"
              ? "JSON"
              : pub.url.endsWith(".atom")
                ? "Atom"
                : "RSS",
        fields:
          id === "gdacs-bulletins"
            ? "Bulletin time, alert type and official GeoRSS point for current incidents. The point is approximate."
            : type.fields,
      }
    : type;
}
