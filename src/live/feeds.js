// Registry of everything the live desk can load. Hosts here are the only hosts the proxy will call.
// Each entry says what the source is, what it costs (nothing), how late it runs and how far it reaches.
// Facts marked "checked" were read from the live source on 2026-12-16; lag is also measured at run time.

const SOCRATA_DAY = 24 * 3600 * 1000;
const floating = (ms) => new Date(ms).toISOString().slice(0, 19);
const query = (params) => Object.entries(params).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');

export const INCIDENT_FEEDS = [
  {
    id: 'seattle-fire', city: 'Seattle, WA', agency: 'Seattle Fire Department', title: 'Seattle Real-Time Fire 911', kind: 'fire',
    host: 'data.seattle.gov', timeZone: 'America/Los_Angeles', bbox: [-122.46, 47.48, -122.22, 47.78],
    sourceUrl: 'https://data.seattle.gov/d/kzjm-xkqj', license: 'Public Domain (portal metadata)',
    publishedEvery: 'Portal says every 5 minutes', typicalLag: 'observed 5 to 60 minutes behind dispatch', status: 'none',
    note: 'Fire and aid dispatches. Medic and aid responses are removed. The feed states no open or closed status.',
    url: (now) => `https://data.seattle.gov/resource/kzjm-xkqj.json?${query({ $limit: 300, $order: 'datetime DESC', $where: `datetime > '${floating(now - 1.5 * SOCRATA_DAY)}'` })}`,
  },
  {
    id: 'sf-police', city: 'San Francisco, CA', agency: 'San Francisco Police (CAD)', title: 'San Francisco law enforcement dispatched calls', kind: 'police',
    host: 'data.sfgov.org', timeZone: 'America/Los_Angeles', bbox: [-122.52, 37.7, -122.35, 37.84],
    sourceUrl: 'https://data.sfgov.org/d/gnap-fj3t', license: 'Open Data Commons PDDL (portal metadata)',
    publishedEvery: 'Multiple times per hour', typicalLag: 'observed about 15 to 30 minutes', status: 'none',
    note: 'Calls the city flags as sensitive are dropped. Locations are intersections. No open or closed status is published here.',
    url: (now) => `https://data.sfgov.org/resource/gnap-fj3t.json?${query({ $limit: 300, $order: 'received_datetime DESC', $where: `sensitive_call=false AND received_datetime > '${floating(now - 1.5 * SOCRATA_DAY)}'` })}`,
  },
  {
    id: 'austin-traffic', city: 'Austin, TX', agency: 'Austin-Travis County traffic reports (CTECC)', title: 'Austin real-time traffic incident reports', kind: 'traffic',
    host: 'data.austintexas.gov', timeZone: 'UTC', bbox: [-98.1, 30.0, -97.4, 30.7],
    sourceUrl: 'https://data.austintexas.gov/d/dx9v-zd7x', license: 'Portal lists no licence; City of Austin open data',
    publishedEvery: 'Multiple times per day (portal); rows seen minutes old', typicalLag: 'about 5 to 15 minutes', status: 'stated',
    note: 'Crashes and road hazards. The feed states ACTIVE or ARCHIVED.',
    url: (now) => `https://data.austintexas.gov/resource/dx9v-zd7x.json?${query({ $limit: 300, $order: 'published_date DESC', $where: `published_date > '${floating(now - 1.5 * SOCRATA_DAY)}'` })}`,
  },
  {
    id: 'dallas-police-active', city: 'Dallas, TX', agency: 'Dallas Police Department', title: 'Dallas Police active calls', kind: 'police',
    host: 'www.dallasopendata.com', timeZone: 'America/Chicago', bbox: [-97.1, 32.6, -96.5, 33.05],
    sourceUrl: 'https://www.dallasopendata.com/d/9fxf-t2tr', license: 'Open Data Commons Attribution License (portal metadata)',
    publishedEvery: 'Every 2 minutes (portal), with intermittent delays noted by the city', typicalLag: 'about 2 to 15 minutes', status: 'active-only', placed: false,
    note: 'Only calls with a unit assigned. The feed publishes a street block, not coordinates, so these rows are listed but cannot be placed on the map.',
    url: () => `https://www.dallasopendata.com/resource/9fxf-t2tr.json?${query({ $limit: 300, $order: 'date DESC, time DESC' })}`,
  },
  {
    id: 'nola-calls', city: 'New Orleans, LA', agency: 'New Orleans Police (OPCD 911)', title: 'New Orleans calls for service 2026', kind: 'police',
    host: 'data.nola.gov', timeZone: 'America/Chicago', bbox: [-90.2, 29.85, -89.6, 30.2],
    sourceUrl: 'https://data.nola.gov/d/es9j-6y5d', license: 'Portal lists no licence; City of New Orleans open data',
    publishedEvery: 'Portal rows refreshed about once a day (checked)', typicalLag: 'delayed, often 12 to 36 hours', status: 'closed-time', delayed: true,
    note: 'Delayed, so it is history for the last day or two, not a live view. Closed time is shown only when the source gives one.',
    url: (now) => `https://data.nola.gov/resource/es9j-6y5d.json?${query({ $limit: 300, $order: 'timecreate DESC', $where: `timecreate > '${floating(now - 4 * SOCRATA_DAY)}'` })}`,
  },
  {
    id: 'montgomery-md', city: 'Montgomery County, MD', agency: 'Montgomery County Police', title: 'Montgomery County police dispatched incidents', kind: 'police',
    host: 'data.montgomerycountymd.gov', timeZone: 'America/New_York', bbox: [-77.55, 38.93, -76.88, 39.36],
    sourceUrl: 'https://data.montgomerycountymd.gov/d/98cc-bc7d', license: 'Public Domain (portal metadata)',
    publishedEvery: 'Portal says 4 times daily', typicalLag: 'delayed, often 4 to 12 hours', status: 'closed-time', delayed: true,
    note: 'Delayed. The disposition column is left out because it can read like a crime finding. Closed time is shown only when given.',
    url: (now) => `https://data.montgomerycountymd.gov/resource/98cc-bc7d.json?${query({ $limit: 300, $order: 'start_time DESC', $where: `start_time > '${floating(now - 3 * SOCRATA_DAY)}'` })}`,
  },
  {
    id: 'chp-california', city: 'California (statewide highways)', agency: 'California Highway Patrol', title: 'CHP statewide incident page', kind: 'traffic',
    host: 'media.chp.ca.gov', timeZone: 'America/Los_Angeles', bbox: [-124.5, 32.5, -114.1, 42.1], format: 'chp-xml',
    sourceUrl: 'https://cad.chp.ca.gov/', license: 'Public CHP incident page; no licence text found',
    publishedEvery: 'Continuously updated XML', typicalLag: 'about 1 to 10 minutes', status: 'listed-active',
    note: 'Current incidents on the CHP list. Incident detail lines are never copied. Locations are rounded.',
    url: () => 'https://media.chp.ca.gov/sa_xml/sa.xml',
  },
];

export const CAMERA_SOURCES = [
  {
    id: 'nyc-dot', title: 'NYC DOT traffic cameras', operator: 'New York City Department of Transportation', operatorUrl: 'https://webcams.nyctmc.org/map',
    host: 'webcams.nyctmc.org', imageHosts: ['webcams.nyctmc.org'], bbox: [-74.3, 40.45, -73.65, 40.95], refreshSeconds: 60,
    terms: 'DOT public camera site. No licence text found; keep the operator link and do not store images.', url: () => 'https://webcams.nyctmc.org/api/cameras', imageTime: 'loaded',
  },
  {
    id: 'seattle-sdot', title: 'Seattle SDOT traffic cameras', operator: 'Seattle Department of Transportation', operatorUrl: 'https://www.seattle.gov/transportation/getting-around/driving/traffic-cameras',
    host: 'web.seattle.gov', imageHosts: ['www.seattle.gov'], bbox: [-122.46, 47.48, -122.22, 47.78], refreshSeconds: 60,
    terms: 'City of Seattle public traffic camera page. No licence text found; keep the operator link.', url: () => 'https://web.seattle.gov/Travelers/api/Map/Data?zoomId=13&type=2', imageTime: 'header',
  },
  {
    id: 'austin-atd', title: 'Austin traffic cameras', operator: 'Austin Transportation and Public Works', operatorUrl: 'https://data.austintexas.gov/d/b4k4-adkb',
    host: 'data.austintexas.gov', imageHosts: ['cctv.austinmobility.io'], bbox: [-98.1, 30.0, -97.4, 30.7], refreshSeconds: 120,
    terms: 'Public Domain (portal metadata). The city says video is not recorded. Some cameras show old images.', imageTime: 'header',
    url: () => `https://data.austintexas.gov/resource/b4k4-adkb.json?${query({ $limit: 600, $where: "camera_status='TURNED_ON'" })}`,
  },
  {
    id: 'usgs-hvo', title: 'USGS Hawaiian Volcano Observatory cameras', operator: 'U.S. Geological Survey, Hawaiian Volcano Observatory', operatorUrl: 'https://www.usgs.gov/volcanoes/kilauea/multimedia/webcams',
    host: null, imageHosts: ['volcanoes.usgs.gov'], timeHosts: ['volcanoes.usgs.gov'], bbox: [-156.1, 18.9, -154.8, 20.3], refreshSeconds: 120,
    terms: 'U.S. Government work, public domain. Camera positions are the volcano, not the camera.', url: null, imageTime: 'header', fixed: true,
  },
];

// Cameras on the USGS list that were fetched on 2026-12-16 and returned an image under 10 minutes old.
// The words come from the USGS webcam page. Positions are the Kilauea summit, not the camera.
const KILAUEA = { lat: 19.406, lon: -155.281 };
export const USGS_HVO_CAMERAS = [
  ['KWcam', 'Halema\u02bbuma\u02bbu and caldera floor, from the west rim, looking southeast'],
  ['F1cam', 'Kilauea summit thermal view from the west rim, looking southeast'],
  ['V1cam', 'Kilauea, west Halema\u02bbuma\u02bbu crater'],
  ['V2cam', 'Kilauea, east Halema\u02bbuma\u02bbu crater'],
  ['V3cam', 'Kilauea, south Halema\u02bbuma\u02bbu crater'],
  ['K2cam', 'Kilauea caldera from Uekahuna bluff'],
  ['KPcam', 'Kilauea summit from Mauna Loa Strip Road'],
  ['S1cam', 'Upper Southwest Rift Zone of Kilauea, looking south'],
  ['B1cam', 'Kilauea caldera down-dropped block and Halema\u02bbuma\u02bbu'],
  ['KOcam', 'Upper East Rift Zone from Mauna Ulu'],
].map(([code, name]) => ({
  id: `usgs-hvo-${code.toLowerCase()}`, name: `${code}: ${name}`, lat: KILAUEA.lat, lon: KILAUEA.lon, placeNote: 'Placed at the Kilauea summit',
  imageUrl: `https://volcanoes.usgs.gov/cams/${code}/images/M.jpg`,
}));

// Official broadcaster live streams. channelId was matched to the broadcaster's name through YouTube's own
// channel feed on 2026-12-16 (feeds/videos.xml author). Embedding is the broadcaster's setting: a stream can be
// offline or can refuse embedding, so every tile links out. ownership.label is shown beside every channel; ownership.source is the page that states it (checked on the date given), or the label is 'Not verified'.
export const NEWS_CHANNELS = [
  { id: 'aljazeera-en', name: 'Al Jazeera English', country: 'Qatar', language: 'en', channelId: 'UCNye-wNBqNL5ZzHSJj3l8Bg', homepage: 'https://www.aljazeera.com/live', ownership: { label: 'Part state-funded', basis: 'Al Jazeera describes itself as “an independent news organisation funded in part by the Qatari government”. Its page does not say who owns it.', source: 'https://www.aljazeera.com/about-us', checked: '2026-12-16' } },
  { id: 'dw-news', name: 'DW News', country: 'Germany', language: 'en', channelId: 'UCknLrEdhRCp1aegoMqRaCZg', homepage: 'https://www.dw.com/en/live-tv/channel-english', ownership: { label: 'State-funded', basis: 'Deutsche Welle is financed almost entirely from the budget of the German federal government’s Commissioner for Culture and the Media; the 2026 federal grant is about 415 million euros.', source: 'https://www.bundesregierung.de/breg-de/bundesregierung/bundeskanzleramt/deutsche-welle-kabinett-2436130', checked: '2026-12-16' } },
  { id: 'france24-en', name: 'FRANCE 24 English', country: 'France', language: 'en', channelId: 'UCQfwfsi5VrQ8yKZ-UWmAEFg', homepage: 'https://www.france24.com/en/live', ownership: { label: 'State-funded', basis: 'France Médias Monde, whose media include FRANCE 24, is financed by an allocation of a fraction of French VAT receipts: about 90% of its annual budget, 273.1 million euros in 2026.', source: 'https://www.francemediasmonde.com/en/about-us/financing/', checked: '2026-12-16' } },
  { id: 'euronews-en', name: 'euronews', country: 'France / Europe', language: 'en', channelId: 'UCSrZ3UV4jOidv8ppoVuvW9Q', homepage: 'https://www.euronews.com/live', ownership: { label: 'Mixed ownership', basis: 'Euronews lists its shareholders as Alpac Capital (97.6%), ADMIC (Abu Dhabi), SNRT (Morocco) and PBS (Malta). The page does not say how it is funded.', source: 'https://www.euronews.com/about', checked: '2026-12-16' } },
  { id: 'skynews', name: 'Sky News', country: 'United Kingdom', language: 'en', channelId: 'UCoMdktPbSTixAyNGwb-UYkQ', homepage: 'https://news.sky.com/watch-live', ownership: { label: 'Commercial', basis: 'Sky, which broadcasts Sky News, says it is owned by Comcast Corporation, a global media and technology company.', source: 'https://www.skygroup.sky/about-us', checked: '2026-12-16' } },
  { id: 'abc-au', name: 'ABC News Australia', country: 'Australia', language: 'en', channelId: 'UCVgO39Bk5sMo66-6o6Spn6Q', homepage: 'https://www.abc.net.au/news/', ownership: { label: 'Public broadcaster', basis: 'Under the ABC Act 1983 the ABC is a body corporate (s 5), is paid the money Parliament appropriates for it (s 67) and, with stated exceptions, is not subject to direction by the Government (s 78(6)).', source: 'https://www.legislation.gov.au/C2004A02723/2018-03-14/2018-03-14/text/original/epub/OEBPS/document_1/document_1.html', checked: '2026-12-16' } },
  { id: 'cna', name: 'CNA', country: 'Singapore', language: 'en', channelId: 'UC83jt4dlz1Gjl58fzQrrKZg', homepage: 'https://www.channelnewsasia.com/watch', ownership: { label: 'State-owned', basis: 'State Media Monitor reports that Mediacorp, whose assets include CNA, is wholly owned by Temasek Holdings, which is in turn wholly owned by Singapore’s Minister for Finance.', source: 'https://statemediamonitor.com/?p=212', checked: '2026-12-16' } },
  { id: 'nhk-world', name: 'NHK WORLD-JAPAN', country: 'Japan', language: 'en', channelId: 'UCSPEjw8F2nQDtmUKPFNF7_A', homepage: 'https://www3.nhk.or.jp/nhkworld/en/live/', ownership: { label: 'Public broadcaster', basis: 'The Reuters Institute’s Digital News Report 2025 calls NHK “the public broadcaster” and refers to its receiving fees.', source: 'https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/japan', checked: '2026-12-16' } },
  { id: 'trt-world', name: 'TRT World', country: 'T\u00fcrkiye', language: 'en', channelId: 'UC7fWeaHhqgM4Ry-RMpM2YYw', homepage: 'https://www.trtworld.com/live', ownership: { label: 'State-controlled', basis: 'State Media Monitor says TRT, which includes TRT World, gets most of its revenue from a state-mandated levy on electronic devices (83.6% in 2024) and that Board and Director General appointments depend on the President.', source: 'https://statemediamonitor.com/2025/09/turkish-radio-and-television-trt/', checked: '2026-12-16' } },
  { id: 'cgtn', name: 'CGTN', country: 'China', language: 'en', channelId: 'UCgrNz-aDmcr2uuto8_DL2jg', homepage: 'https://www.cgtn.com/live', ownership: { label: 'State-run', basis: 'Reporters Without Borders says CGTN operates under China Media Group, is mainly funded by the Chinese government and is under the direct control of the Chinese Communist Party’s central propaganda department.', source: 'https://rsf.org/fr/un-m%C3%A9gaphone-en-65-langues-comment-le-m%C3%A9dia-d-%C3%A9tat-chinois-cgtn-fa%C3%A7onne-les-r%C3%A9cits-de-p%C3%A9kin-dans-le', checked: '2026-12-16' } },
  { id: 'wion', name: 'WION', country: 'India', language: 'en', channelId: 'UC_gUM8rL-Lrg6O3adPW9K1g', homepage: 'https://www.wionews.com/live-tv', ownership: { label: 'Commercial', basis: 'The Media Ownership Monitor lists World Is One News among Zee Media Corporation’s TV outlets. Zee Media is a listed company: 30.89% of shares are publicly traded and 69.11% are held through the Essel Group.', source: 'https://india.mom-gmr.org/en/owners/companies/detail/company/company/show/zee-media-corporation/', checked: '2026-12-16' } },
  { id: 'tagesschau', name: 'tagesschau', country: 'Germany', language: 'de', channelId: 'UC5NOEUbkLheQcaaRldYW5GA', homepage: 'https://www.tagesschau.de/multimedia/livestreams/index.html', ownership: { label: 'Public broadcaster', basis: 'The Reuters Institute’s Digital News Report 2025 says German public service broadcasters, including ARD with its Tagesschau, are funded through the licence fee.', source: 'https://reutersinstitute.politics.ox.ac.uk/digital-news-report/2025/germany', checked: '2026-12-16' } },
  { id: 'bloomberg-tv', name: 'Bloomberg Television', country: 'United States', language: 'en', channelId: 'UCIALMKvObZNtJ6AmdCLP7Lg', homepage: 'https://www.bloomberg.com/live', ownership: { label: 'Commercial', basis: 'EBSCO reports that Michael Bloomberg owned more than 88 percent of Bloomberg LP (January 2025) and that the company operates Bloomberg Television.', source: 'https://www.ebsco.com/research-starters/information-technology/bloomberg-lp', checked: '2026-12-16' } },
  { id: 'abc-us', name: 'ABC News', country: 'United States', language: 'en', channelId: 'UCBi2mrWuNuyYy4gbM6fU18Q', homepage: 'https://abcnews.go.com/Live', ownership: { label: 'Commercial', basis: 'The Walt Disney Company lists ABC News among its brands.', source: 'https://thewaltdisneycompany.com/about/', checked: '2026-12-16' } },
  { id: 'nbc-news', name: 'NBC News', country: 'United States', language: 'en', channelId: 'UCeY0bbntWzzVIaj2z3QigXg', homepage: 'https://www.nbcnews.com/now', ownership: { label: 'Commercial', basis: 'NBCUniversal says it is a subsidiary of Comcast Corporation and that it owns and operates NBC News.', source: 'https://www.nbcuniversal.com/about', checked: '2026-12-16' } },
  { id: 'nasa', name: 'NASA', country: 'United States', language: 'en', channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ', homepage: 'https://www.nasa.gov/nasatv/', ownership: { label: 'Government agency', basis: 'USAGov lists NASA in its A-Z index of U.S. government departments and agencies.', source: 'https://www.usa.gov/agencies/national-aeronautics-and-space-administration', checked: '2026-12-16' } },
];

export const ALLOWED_PROXY_HOSTS = new Set([
  ...INCIDENT_FEEDS.map((feed) => feed.host),
  ...CAMERA_SOURCES.filter((source) => source.host).map((source) => source.host),
]);

export function feedById(id) { return INCIDENT_FEEDS.find((feed) => feed.id === id) || null; }
export function cameraSourceById(id) { return CAMERA_SOURCES.find((source) => source.id === id) || null; }
export function newsChannelById(id) { return NEWS_CHANNELS.find((channel) => channel.id === id) || null; }

export function embedUrl(channel) {
  return `https://www.youtube-nocookie.com/embed/live_stream?channel=${encodeURIComponent(channel.channelId)}&autoplay=1&playsinline=1&rel=0&modestbranding=1`;
}
export function watchUrl(channel) {
  return `https://www.youtube.com/channel/${encodeURIComponent(channel.channelId)}/live`;
}
