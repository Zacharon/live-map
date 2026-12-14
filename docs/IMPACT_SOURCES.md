# Live Map source and card guide

Open **View sources** on the public globe for the most recent check, previous checks in this tab, and the status of each provider. Expand a row for its field mapping, the next eligible check when available and any local request budget. A zero record count means that a checked endpoint returned no accepted event records. Some providers return observations separately. Unavailable, disabled, configuration required and stale are distinct states.

## How to read a card

Each card retains a public identifier, source, category, title, timestamp, reporting status and a validated original link when supplied. The inspector shows precision, coordinates or the first polygon vertex, reported metrics and available scores. Unknown values stay unknown. Region names alone never establish a marker. Hazard and service timestamps can describe source publication or observation time. They may differ from when the incident started.

Both search boxes look up normalized text locally. The situation feed also offers place navigation, listed separately from matched reports. Follow zoom narrows reports to visible locations. Choose Worldwide for unlocated or offscreen matches. Search includes provider records before map display limits, publisher metadata, locations, tags, type, identifiers and each linked report. You can also search the regional contacts and orbital catalog currently loaded in that browser. An empty **Browse** lists all loaded public records. The 7, 14 and 30 day windows use dated records only. All dates includes undated records. Future notices are excluded. The personal queue remains separate from search. Search never uploads a query or profile.

For multiple reports, use **Multiple reports only** and open a result. A shared story URL, matching GDACS identifier, a GDELT storyline across publishers in a six-hour window or a cross-provider association in the canonical event feed can link reports. Matched reports are related evidence, which may be syndication or a proximity match. Neither the source count nor matching text establishes independent confirmation. Separate IDs from the same hazard provider retain separate geometry. Use Only reports with a map location to narrow the situation feed. Nearby map glyphs can cluster at low zoom. A +N on a map label indicates nearby positions, independent of the linked report count.

## Formats and card fields

Type | Input | Provider IDs | Card fields
---|---|---|---
Hazards | GeoJSON / JSON | usgs, eonet, nws-alerts, gdacs, nhc-current-storms | Place, event time, severity when supplied, coordinates or warning area. Quakes include magnitude and depth.
Wildfires | CSV | firms-open, nasa-firms | Clustered thermal detections, observation time and location. A detection is not an incident perimeter.
Travel | FAA XML | faa | Airport code, status time, reason and reported end window.
Aircraft | ADS-B state | adsb-lol, opensky, opensky-network | Callsign or identifier, observed position, heading, altitude and speed when supplied.
Vessels | AIS / GeoJSON | digitraffic-ais | Vessel identifier, observed position, course and speed when supplied.
Orbit | TLE | stations, weather, gps-ops, starlink, celestrak, satnogs | Object name, catalog number and calculated position at the selected time.
Space weather | JSON | noaa-swpc, donki | Alert or storm ID and event time. No inferred local impact.
Service status | Status API / Atom / RSS | aws, azure, gcp, statuspage | Service, incident title, reported time and original notice. Historical notices may be resolved.
Network | JSON | ripestat | Network observation, reporting interval and publisher.
Advisories | Catalog / JSON | cisa-kev, nvd | Vendor, product, advisory identifier and publication date. Applicability is unknown.
Economy | JSON / filings | sec-edgar, fred, eia | Series, issuer or filing title, date and reporting agency.
World | Reports / JSON | reliefweb, gdelt | Headline, publisher, date and original link.
Bulletins | RSS / Atom | official-rss, weather-rss, health-rss, positive-rss, security-rss | Publisher, title, publication time and source link.
News | RSS | principal-news, principal-press, office-news | Headline, publisher and publication date. A mention is not proof of impact.
Community | Public API | youtube, bluesky, mastodon, hacker-news, wikimedia, twitch, kick | Post title, source and timestamp. Unverified public lead.
Reference | Local geography | chokepoints | Named passage and position. Traffic is unknown without observations.

## Public event adapters

The event scheduler enforces an in-process daily request allowance, shared by the visitors to that process. The actual interval can increase after multiple requests, failures or provider throttling. Activation, provider terms and configuration still apply. The local unkeyed switches do not change hosted settings.

Provider | ID | Minimum interval in minutes | Local requests per UTC day
---|---|---|---
NOAA NHC / CPHC current storms | nhc-current-storms | 5 | 288
USGS Earthquake Hazards Program | usgs | 2 | 720
NASA EONET | eonet | 2 | 720
NOAA/NWS Active Alerts | nws-alerts | 2 | 720
Global Disaster Alert and Coordination System | gdacs | 10 | 144
NASA FIRMS | nasa-firms | 30 | 48
NOAA Space Weather Prediction Center | noaa-swpc | 15 | 96
ReliefWeb V2 | reliefweb | 20 | 144
CISA Known Exploited Vulnerabilities | cisa-kev | 60 | 48
NIST National Vulnerability Database | nvd | 120 | 40
SEC EDGAR | sec-edgar | 5 | 180
Federal Reserve Economic Data | fred | 60 | 48
U.S. Energy Information Administration | eia | 60 | 72
GDELT DOC API | gdelt | 15 | 96
Official RSS and Atom Feeds | official-rss | 20 | 96
Official Security RSS Feeds | security-rss | 30 | 72
Official Weather and Hazard RSS Feeds | weather-rss | 15 | 96
Official Health and Humanitarian RSS Feeds | health-rss | 60 | 48
Official Positive Development RSS Feeds | positive-rss | 360 | 24
Official Statuspage Incidents | statuspage | 5 | 180
RIPEstat | ripestat | 30 | 72
Cloudflare Radar | cloudflare-radar | 5 | 144
YouTube Data API | youtube | 30 | 48
Bluesky AppView | bluesky | 15 | 96
Mastodon API | mastodon | 20 | 72
Hacker News API | hacker-news | 15 | 96
Wikimedia Recent Changes | wikimedia | 30 | 48
Twitch API | twitch | 30 | 24
Kick developer access | kick | 30 | 24

## Official collections

Publisher | Collection | Topic
---|---|---
[CISA Cybersecurity Advisories](https://www.cisa.gov/cybersecurity-advisories/all.xml) | official-rss | cyber
[SEC Press Releases](https://www.sec.gov/news/pressreleases.rss) | official-rss | finance
[Federal Reserve Press Releases](https://www.federalreserve.gov/feeds/press_all.xml) | official-rss | finance
[GitHub Status History](https://www.githubstatus.com/history.atom) | official-rss | infrastructure
[Cloudflare Status History](https://www.cloudflarestatus.com/history.atom) | official-rss | infrastructure
[UN News: Peace and Security](https://news.un.org/feed/subscribe/en/news/topic/peace-and-security/feed/rss.xml) | security-rss | conflict
[NOAA National Hurricane Center Atlantic](https://www.nhc.noaa.gov/xml/TWOAT.xml) | weather-rss | storm
[NOAA Storm Prediction Center](https://www.spc.noaa.gov/products/spcrss.xml) | weather-rss | storm
[NOAA Storm Prediction Center Watches](https://www.spc.noaa.gov/products/spcwwrss.xml) | weather-rss | storm
[IFRC News](https://www.ifrc.org/rss.xml) | health-rss | humanitarian
[NASA News](https://www.nasa.gov/news-release/feed/) | positive-rss | other
[U.S. National Science Foundation News](https://www.nsf.gov/rss/rss_www_news.xml) | positive-rss | other
[NOAA News](https://www.noaa.gov/rss.xml) | official-rss | other
[European Central Bank Press](https://www.ecb.europa.eu/rss/press.html) | official-rss | finance
[CDC Newsroom](https://tools.cdc.gov/podcasts/feed.asp?feedid=183) | health-rss | other
[WHO News (English)](https://www.who.int/rss-feeds/news-english.xml) | health-rss | other
[IAEA News](https://www.iaea.org/feeds/topnews) | security-rss | other
[NOAA National Hurricane Center Pacific](https://www.nhc.noaa.gov/xml/TWOEP.xml) | weather-rss | storm
[NASA Earth Observatory](https://science.nasa.gov/feed/?science_org=19791%2C22453) | positive-rss | other

## Supplemental sources and publisher metadata

The proxy reads fixed endpoints. It keeps the title, source link and dates from publisher feeds, discarding article text. No linked story is fetched. Public status history can include resolved issues. The fixed financial and office feeds supplement general coverage. The site never substitutes search terms into an upstream URL.

Publisher | ID | Type | Format | Minimum cache minutes
---|---|---|---|---
[principal-news](https://www.bing.com/news/search?q=%22Principal%20Financial%22&format=rss) | principal-news | News | RSS | 30
[office-news](https://www.bing.com/news/search?q=%22Microsoft%20365%22%20outage&format=rss) | office-news | News | RSS | 30
[principal-press](https://feeds.finance.yahoo.com/rss/2.0/headline?s=PFG&region=US&lang=en-US) | principal-press | News | RSS | 30
[faa](https://nasstatus.faa.gov/api/airport-status-information) | faa | Travel | FAA XML | 2
[donki](https://api.nasa.gov/DONKI/GST) | donki | Space weather | JSON | 60
[firms-open](https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv) | firms-open | Wildfires | CSV | 30
[aws](https://status.aws.amazon.com/rss/all.rss) | aws | Service status | Status API / Atom / RSS | 5
[azure](https://azure.status.microsoft/en-us/status/feed/) | azure | Service status | Status API / Atom / RSS | 5
[gcp](https://status.cloud.google.com/feed.atom) | gcp | Service status | Status API / Atom / RSS | 5
[UN News](https://news.un.org/feed/subscribe/en/news/all/rss.xml) | un-news | World | RSS | 15
[GDACS bulletins](https://www.gdacs.org/xml/rss.xml) | gdacs-bulletins | Hazards | GeoRSS | 10
[NWS headlines](https://www.weather.gov/rss_page.php?site_name=nws) | nws-bulletins | Hazards | RSS | 10
[US Department of Transportation](https://www.transportation.gov/rss.xml) | us-dot | Travel | RSS | 30
[Bank of England](https://www.bankofengland.co.uk/rss/news) | boe-news | Economy | RSS | 30
[EIA Today in Energy](https://www.eia.gov/rss/todayinenergy.xml) | eia-news | Energy | RSS | 60
[FTC Consumer Protection](https://www.ftc.gov/feeds/press-release-consumer-protection.xml) | ftc-news | Consumer | RSS | 30
[FDA recalls](https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/recalls/rss.xml) | fda-recalls | Consumer | RSS | 30
[CPSC recalls](https://www.cpsc.gov/Newsroom/CPSC-RSS-Feed/Recalls-RSS) | cpsc-recalls | Consumer | RSS | 30
[Federal Register](https://www.federalregister.gov/api/v1/documents.json?per_page=50&order=newest&fields[]=title&fields[]=html_url&fields[]=publication_date&fields[]=document_number) | federal-register | Government | JSON | 60
[OpenAI](https://status.openai.com/history.atom) | openai-status | Service status | Atom | 5
[Claude](https://status.claude.com/history.atom) | claude-status | Service status | Atom | 5
[Zoom](https://www.zoomstatus.com/history.atom) | zoom-status | Service status | Atom | 5
[Netlify](https://www.netlifystatus.com/history.atom) | netlify-status | Service status | Atom | 5
[Vercel](https://www.vercel-status.com/history.atom) | vercel-status | Service status | Atom | 5
[Supabase](https://status.supabase.com/history.atom) | supabase-status | Service status | Atom | 5
[DigitalOcean](https://status.digitalocean.com/history.atom) | digitalocean-status | Service status | Atom | 5
[Reddit](https://www.redditstatus.com/history.atom) | reddit-status | Service status | Atom | 10
[Apple Newsroom](https://www.apple.com/newsroom/rss-feed.rss) | apple-news | Technology | RSS | 30
[Cloudflare blog](https://blog.cloudflare.com/rss/) | cloudflare-news | Technology | RSS | 30
[satnogs](https://db.satnogs.org/api/tle/) | satnogs | Orbit | TLE | 120
[stations](https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=TLE) | stations | Orbit | TLE | 120
[weather](https://celestrak.org/NORAD/elements/gp.php?GROUP=weather&FORMAT=TLE) | weather | Orbit | TLE | 120
[gps-ops](https://celestrak.org/NORAD/elements/gp.php?GROUP=gps-ops&FORMAT=TLE) | gps-ops | Orbit | TLE | 120
[starlink](https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=TLE) | starlink | Orbit | TLE | 120

## Operation and limits

In a visible tab the globe checks reports every two minutes and headlines every five minutes. Selecting a region schedules reads of that rounded area while the center is on screen, the layer is active and the clock is live. Aircraft wait 200 seconds between scheduled reads and vessels 65 seconds. The aircraft adapter counts attempts, including failures, against a rolling allowance of 450 per 24 hours per process. Each adapter also enforces a one-minute spacing between upstream requests. The SatNOGS catalog refreshes after two hours on success. Failed SatNOGS requests back off from ten minutes and respect longer provider pauses. The browser keeps up to 48 status snapshots. Map replay holds captured versions within 24 hours in the current session. Before the first capture the separate event-time view uses available timestamps. Coverage depends on each endpoint and is not a complete archive.

Local limits and caches reset on process restart. Separate serverless instances, external usage of the same key, and non-request credit pricing cannot be controlled by a local counter. Keep shared metered credentials off until the operator supplies a shared quota store and confirms plan costs. An API key, a license agreement or authorization may be needed for optional providers. No paid feeds were activated.

Source discovery is manual. Run `node scripts/impact-discover.mjs` for publisher-advertised links on the reviewed homepages. Feed candidates require separate verification before adding them to the allowlist. Site instructions, directory text and external links never execute or change the registry.

Regenerate this guide with `node scripts/impact-catalog.mjs`.
