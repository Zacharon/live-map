const legalDefault = "Use only permitted providers, respect licenses, and keep credentials server-side.";

function layer(id, name, category, dashboard, sourceName, sourceUrl, overrides = {}) {
  const implemented = Boolean(overrides.implemented);
  const credentialRequired = Boolean(overrides.credentialRequired);
  return {
    id,
    name,
    category,
    description: overrides.description || `${name} layer for the ${dashboard} dashboard.`,
    dashboard,
    sourceName,
    sourceUrl,
    sourceType: overrides.sourceType || "Planned provider",
    refreshInterval: overrides.refreshInterval || "manual",
    credentialRequired,
    enabled: overrides.enabled ?? implemented,
    implemented,
    status: overrides.status || (implemented ? "Live" : credentialRequired ? "Requires API key" : "Planned"),
    attribution: overrides.attribution || sourceName,
    legalNotes: overrides.legalNotes || legalDefault,
  };
}

export const LAYER_CATALOG = [
  layer("earthquakes", "Earthquakes", "Natural hazards", "primary", "USGS Earthquake Hazards Program", "https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php", { implemented: true, enabled: true, sourceType: "Official", refreshInterval: "120 seconds", status: "Live", legalNotes: "USGS public earthquake feeds with attribution." }),
  layer("eonet-hazards", "NASA EONET hazards", "Natural hazards", "primary", "NASA EONET", "https://eonet.gsfc.nasa.gov/docs/v3", { implemented: true, enabled: true, sourceType: "Official", refreshInterval: "120 seconds", status: "Partially available", legalNotes: "NASA EONET public API; upstream outages are shown as partial data." }),
  layer("armed-conflict", "Armed conflict", "Conflict and security", "primary", "ACLED", "https://acleddata.com/", { credentialRequired: true }),
  layer("civil-unrest", "Civil unrest", "Conflict and security", "primary", "ACLED", "https://acleddata.com/", { credentialRequired: true }),
  layer("terrorism-incidents", "Terrorism incidents", "Conflict and security", "primary", "GTD / licensed providers", "https://www.start.umd.edu/gtd/", { credentialRequired: true }),
  layer("military-exercises", "Military exercises", "Conflict and security", "primary", "Official advisories", "https://www.nato.int/", {}),
  layer("missile-alerts", "Missile alerts", "Conflict and security", "primary", "Official government alerts", "https://www.defense.gov/", {}),
  layer("border-incidents", "Border incidents", "Conflict and security", "primary", "Licensed OSINT feeds", "https://acleddata.com/", { credentialRequired: true }),
  layer("security-advisories", "Security advisories", "Conflict and security", "primary", "Travel.State.Gov", "https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories.html", {}),
  layer("displacement", "Displacement", "Conflict and security", "primary", "UNHCR", "https://data.unhcr.org/", {}),
  layer("sanctions", "Sanctions", "Conflict and security", "primary", "OFAC / public sanctions authorities", "https://ofac.treasury.gov/", {}),
  layer("political-instability", "Political instability", "Conflict and security", "primary", "CrisisWatch", "https://www.crisisgroup.org/crisiswatch", {}),
  layer("wildfires", "Wildfires", "Natural hazards", "primary", "NASA FIRMS", "https://firms.modaps.eosdis.nasa.gov/", { credentialRequired: true }),
  layer("storms", "Storms", "Natural hazards", "primary", "NOAA / GDACS", "https://www.gdacs.org/", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds" }),
  layer("floods", "Floods", "Natural hazards", "primary", "GDACS", "https://www.gdacs.org/", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds" }),
  layer("volcanoes", "Volcanoes", "Natural hazards", "primary", "NASA EONET", "https://eonet.gsfc.nasa.gov/docs/v3", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds", status: "Partially available" }),
  layer("droughts", "Droughts", "Natural hazards", "primary", "GDACS", "https://www.gdacs.org/", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds" }),
  layer("extreme-temperatures", "Extreme temperatures", "Natural hazards", "primary", "NOAA/NWS", "https://www.weather.gov/documentation/services-web-alerts", {}),
  layer("tsunamis", "Tsunamis", "Natural hazards", "primary", "NOAA Tsunami Warning Center", "https://www.tsunami.gov/", {}),
  layer("landslides", "Landslides", "Natural hazards", "primary", "NASA / USGS", "https://www.usgs.gov/", {}),
  layer("severe-weather-alerts", "Severe weather alerts", "Natural hazards", "primary", "NOAA/NWS", "https://www.weather.gov/documentation/services-web-alerts", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds" }),
  layer("submarine-cables", "Submarine cables", "Infrastructure", "primary", "TeleGeography", "https://www.submarinecablemap.com/", { sourceType: "Reference", legalNotes: "Use only if license terms permit embedding or link out to provider." }),
  layer("cable-landing-stations", "Cable landing stations", "Infrastructure", "technology", "TeleGeography", "https://www.submarinecablemap.com/", {}),
  layer("internet-disruptions", "Internet disruptions", "Infrastructure", "technology", "Cloudflare Radar / IODA", "https://radar.cloudflare.com/", {}),
  layer("power-outages", "Power outages", "Infrastructure", "primary", "Provider-specific outage feeds", "https://www.eia.gov/", {}),
  layer("power-grid-assets", "Power-grid assets", "Infrastructure", "primary", "OpenStreetMap / official data", "https://www.openstreetmap.org/", {}),
  layer("ports", "Ports", "Infrastructure", "commodity", "World Port Index", "https://msi.nga.mil/Publications/WPI", {}),
  layer("airports", "Airports", "Infrastructure", "primary", "OurAirports", "https://ourairports.com/data/", {}),
  layer("pipelines", "Pipelines", "Infrastructure", "commodity", "EIA / public datasets", "https://www.eia.gov/maps/", {}),
  layer("refineries", "Refineries", "Infrastructure", "commodity", "EIA", "https://www.eia.gov/", {}),
  layer("nuclear-facilities", "Nuclear facilities", "Infrastructure", "primary", "IAEA PRIS", "https://pris.iaea.org/", {}),
  layer("commercial-aircraft", "Commercial aircraft", "Transportation", "primary", "ADS-B Exchange / licensed ADS-B", "https://www.adsbexchange.com/", { credentialRequired: true }),
  layer("emergency-aviation", "Emergency aviation", "Transportation", "primary", "Licensed ADS-B", "https://www.adsbexchange.com/", { credentialRequired: true }),
  layer("maritime-vessels", "Maritime vessels", "Transportation", "commodity", "AIS provider", "https://www.marinetraffic.com/", { credentialRequired: true, legalNotes: "Do not scrape restricted vessel-tracking sites." }),
  layer("shipping-congestion", "Shipping congestion", "Transportation", "commodity", "AIS provider", "https://www.marinetraffic.com/", { credentialRequired: true }),
  layer("port-disruptions", "Port disruptions", "Transportation", "commodity", "Official port advisories", "https://msi.nga.mil/", {}),
  layer("airspace-restrictions", "Airspace restrictions", "Transportation", "primary", "FAA / NOTAM providers", "https://www.faa.gov/", {}),
  layer("maritime-advisories", "Maritime advisories", "Transportation", "commodity", "MSCI advisories", "https://www.msciadvisories.org/", {}),
  layer("stock-exchanges", "Stock exchanges", "Finance and commodities", "finance", "Exchange registry fixture", "data/exchanges.js", { implemented: true, enabled: true, sourceType: "Development fixture", status: "Delayed" }),
  layer("global-indices", "Global indices", "Finance and commodities", "finance", "Finance provider adapter", "https://www.alphavantage.co/", { credentialRequired: true }),
  layer("foreign-exchange", "Foreign exchange", "Finance and commodities", "finance", "Finance provider adapter", "https://www.exchangerate.host/", {}),
  layer("cryptocurrency", "Cryptocurrency", "Finance and commodities", "finance", "CoinGecko", "https://www.coingecko.com/en/api", {}),
  layer("oil", "Oil", "Finance and commodities", "commodity", "EIA / finance provider", "https://www.eia.gov/opendata/", {}),
  layer("natural-gas", "Natural gas", "Finance and commodities", "commodity", "EIA", "https://www.eia.gov/opendata/", {}),
  layer("gold", "Gold", "Finance and commodities", "commodity", "Finance provider adapter", "https://www.lbma.org.uk/", { credentialRequired: true }),
  layer("silver", "Silver", "Finance and commodities", "commodity", "Finance provider adapter", "https://www.lbma.org.uk/", { credentialRequired: true }),
  layer("copper", "Copper", "Finance and commodities", "commodity", "Finance provider adapter", "https://www.lme.com/", { credentialRequired: true }),
  layer("agriculture", "Agriculture", "Finance and commodities", "commodity", "FAO / finance provider", "https://www.fao.org/", {}),
  layer("ransomware-reports", "Ransomware reports", "Cyber and technology", "technology", "Licensed cyber provider", "https://www.cisa.gov/", { credentialRequired: true }),
  layer("data-breaches", "Data breaches", "Cyber and technology", "technology", "Public notices / licensed provider", "https://www.cisa.gov/", {}),
  layer("vulnerability-alerts", "Vulnerability alerts", "Cyber and technology", "technology", "CISA KEV", "https://www.cisa.gov/known-exploited-vulnerabilities-catalog", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds" }),
  layer("service-outages", "Service outages", "Cyber and technology", "technology", "Status pages", "https://www.githubstatus.com/", { implemented: true, sourceType: "Official", refreshInterval: "120 seconds" }),
  layer("cloud-outages", "Cloud outages", "Cyber and technology", "technology", "Cloud provider status pages", "https://status.aws.amazon.com/", {}),
  layer("routing-incidents", "Internet routing incidents", "Cyber and technology", "technology", "BGPStream / IODA", "https://ioda.inetintel.cc.gatech.edu/", {}),
  layer("malware-campaigns", "Malware campaigns", "Cyber and technology", "technology", "CERT advisories", "https://www.cisa.gov/news-events/cybersecurity-advisories", {}),
  layer("cert-advisories", "CERT advisories", "Cyber and technology", "technology", "CISA", "https://www.cisa.gov/news-events/cybersecurity-advisories", {}),
  layer("humanitarian-aid", "Humanitarian aid", "Positive and humanitarian", "happy", "ReliefWeb", "https://reliefweb.int/", {}),
  layer("disaster-recovery", "Disaster recovery", "Positive and humanitarian", "happy", "ReliefWeb", "https://reliefweb.int/", {}),
  layer("ceasefires", "Ceasefires", "Positive and humanitarian", "happy", "CrisisWatch / official sources", "https://www.crisisgroup.org/crisiswatch", {}),
  layer("conservation", "Conservation", "Positive and humanitarian", "happy", "Official conservation sources", "https://www.iucn.org/", {}),
  layer("public-health-improvements", "Public-health improvements", "Positive and humanitarian", "happy", "WHO", "https://www.who.int/", {}),
  layer("scientific-milestones", "Scientific milestones", "Positive and humanitarian", "happy", "NASA / science agencies", "https://www.nasa.gov/", {}),
];

export function layersForDashboard(dashboardId) {
  return LAYER_CATALOG.filter((layerItem) => layerItem.dashboard === dashboardId || dashboardId === "primary");
}

// Presentation metadata extends the existing catalog; it is not a provider activation.
for (const item of LAYER_CATALOG) {
  item.renderKind = ['ports','airports','stock-exchanges','submarine-cables'].includes(item.id) ? 'reference' : ['commercial-aircraft','maritime-vessels'].includes(item.id) ? 'moving-object' : 'events';
  if (['ports','airports'].includes(item.id)) Object.assign(item,{implemented:true,enabled:false,status:'Reference sample',sourceType:'Reference',refreshInterval:'Static curated sample',description:'Small existing reference registry; no live traffic or complete coverage.'});
  if (['commercial-aircraft','maritime-vessels'].includes(item.id)) Object.assign(item,{minimumZoom:7,status:'Authorization / configuration required',enabled:false});
}
LAYER_CATALOG.push(layer('synthetic-wind-proof','Synthetic wind proof','Weather fields','primary','Synthetic mathematical test field','https://example.com/synthetic-fixture',{implemented:true,enabled:false,status:'Demo only',sourceType:'Synthetic test',refreshInterval:'No polling',description:'Explicit demo mode only; vector arrows in m/s, surface 10 m. No real weather.'}));
Object.assign(LAYER_CATALOG.at(-1),{renderKind:'field',demoOnly:true,opacity:true});
