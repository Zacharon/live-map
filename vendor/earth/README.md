# The painted Earth

Four pictures of the whole world in longitude and latitude, used by `src/map/earth-paint.js` on the first screen's
globe, the flat map and the Cesium globe. The 2048 px pair opens the page. The 4096 px pair loads when it is needed.

- `relief-*.webp`: land relief in the light half of the scale, sea depth in the dark half.
- `lights-*.webp`: city lights at night. **A 2016 composite, not live.** The page says so wherever they show.

## Sources

All public domain. Downloaded 2026-12-23.

| File | Source | SHA-256 |
|---|---|---|
| `SR_50M.zip` | [Natural Earth 1:50m shaded relief](https://naciscdn.org/naturalearth/50m/raster/SR_50M.zip) | `ff810f5f2747463fd8ffa612b23e5f5e5d593a345218976872b6749610976ab7` |
| `OB_50M.zip` | [Natural Earth 1:50m ocean bottom](https://naciscdn.org/naturalearth/50m/raster/OB_50M.zip) | `7339ee90615232596bbfd67f20c09bbefaef596ab0fdddc45dcb56edc3b98710` |
| `ne_50m_land.geojson`, `ne_50m_lakes.geojson` | [Natural Earth vector v5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) | `e874b27a51d146452be360cafb3cc50c86001074a67d534113e6534682f9826b`, `d350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52` |
| `black-marble-2016.jpg` | NASA Black Marble 2016, layer `VIIRS_Black_Marble` from [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api), WMS GetMap, EPSG:4326, 4096 by 2048 | `29588cbd1170ae1f3ee634e9acfd3bb77b0a3a5964d49dc272b3c300506941b2` |

Terms: [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) is public domain. NASA imagery may be used
freely; NASA asks for a credit and does not endorse this project.

## Changes

`scripts/build-earth-pictures.py` makes the pictures. It scales the sources down, joins relief and sea depth at the
coastline, and removes moonlit ground and snow from the lights, so nothing but settlements shines. That also removes
faint lights north of 57° and everything north of 71.5° or south of 58° S.
