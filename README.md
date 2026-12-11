# Quiet Miles

Quiet Miles is a browser-based bike route planner. It opens near Lancaster, Pennsylvania. Click the map to add a start and destination, then add intermediate stops as needed. Drag a map dot to move it, or select the dot and choose **Delete point**. Switch **Snap to roads** off to draw the next leg as a straight line. Turn it on again to resume routing along roads. Each leg keeps the mode chosen when its endpoint was added. Click an existing route line to insert a point in that leg and keep its routing mode. Download the resulting track with **Download GPX**.

Drop a GPX file anywhere on the page or use **Upload GPX** to reopen a ride. New Quiet Miles exports restore the original editing points and each leg’s routing mode. Older GPX files get editing points inferred from the track. The original track is shown on import, and edits to those inferred legs use straight lines.

## Run locally

Use Node.js 22.12+ (or 20.19+), then run:

```sh
npm ci
npm run dev
```

Open the URL printed by Vite, normally http://localhost:5173. Vite refreshes the browser as you edit the app.

## Routing and elevation

- **Local development (`npm run dev`)** uses browser routing by default. With **Snap to roads** enabled, [omt-router](https://github.com/AbelVM/omt-router) calculates each bicycle leg using vector tiles fetched on demand from [OpenFreeMap's public endpoint](https://tiles.openfreemap.org/planet). Look for **Browser routing is active**. If a leg fails, try moving the points closer to roads or adding an intermediate point.
- **Production builds and local preview** use [Valhalla](https://valhalla.github.io/valhalla/start/introduction/) for road-preferred bicycle routing. The profile can use suitable connecting bike paths. To compare a ride in development, open `http://localhost:5173/?routing=valhalla` before adding the waypoints.

The two routers can choose different roads and paths. Traffic filters change the map display. Use waypoints to guide the route toward the roads you prefer.

The elevation profile and estimated total ascent use [Mapzen Terrarium elevation tiles](https://registry.opendata.aws/terrain-tiles/). For drawn and imported routes, the browser downloads the tiles it needs and reads elevations from the corresponding pixels at zoom 13. The **Topo** basemap shows terrain and contour lines from [OpenTopoMap](https://opentopomap.org/).

Browser routing is a development prototype. A public release would need to address the [router’s AGPL-3.0 license](https://github.com/AbelVM/omt-router/blob/main/LICENSE) and confirm on-demand routing use under [OpenFreeMap’s terms](https://openfreemap.org/tos/). The map credits OpenFreeMap, OpenMapTiles, and OpenStreetMap contributors.

## Build and preview

Run `npm run build` to generate `dist/`, then `npm run preview` to check that build locally. You can publish `dist/` to a static host. Quiet Miles accesses public map, routing, elevation, and traffic services from the browser without an application server, account, or API key.

## Publish to GitHub Pages

1. Run `npm run build:pages` to generate the site in `docs/`.
2. Commit and push the generated `docs/` folder on your publishing branch.
3. In the GitHub repository, open **Settings → Pages**. Select **Deploy from a branch**, choose that branch and **/docs**, then save.

Rebuild and commit `docs/` when publishing app changes. [GitHub Pages publishing options](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Traffic data

- [PennDOT Traffic Information Repository](https://gis.penndot.pa.gov/TIRe) and the [PennDOT roadway traffic service](https://gis.penndot.pa.gov/gis/rest/services/opendata/roadwaytraffic/MapServer/0) supply Pennsylvania AADT. [FHWA HPMS](https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/HPMS_National_2024_FullJoin_FHWA/FeatureServer) supplies the 2024 nationwide snapshot. AADT rates are divided by 1,440 minutes to get the day-long average in vehicles per minute.
- [CTDOT AADT](https://services1.arcgis.com/FCaUeJ5SOVtImake/arcgis/rest/services/CTDOT_Traffic_Monitoring_Data/FeatureServer/1) and [Ohio DOT Traffic Count Segments](https://tims.dot.state.oh.us/ags/rest/services/Roadway_Information/Traffic_Count_Segments/MapServer/0) supply state and local road-segment counts in Connecticut and Ohio.
- [DVRPC Traffic Count Locations](https://catalog.dvrpc.org/dataset/dvrpc-traffic-count-locations) adds vehicle-volume counts in Greater Philadelphia, including southeastern Pennsylvania and parts of New Jersey. Colored dots mark count sites. Hover or long-press for the study year and direction when available.
- Regional sources appear when the map view overlaps their approximate coverage bounds. The browser remembers each source setting when you leave and return to its region.
- [MyBikeTraffic](https://www.mybiketraffic.com/data/traffic) provides radar-observed passes per minute of sampled riding. Sample times and coverage vary by road, and the rate measures vehicles passing participating riders.
- Dashed roads show where [OpenStreetMap road geometry via OpenFreeMap](https://openfreemap.org/) has no nearby, similarly aligned count in the loaded sources. Matching is approximate, particularly around parallel roads and divided highways. The color legend and range sliders use a logarithmic scale with finer steps below one vehicle per minute. Hover or long-press to inspect a road, including roads outside the selected range. The no-count layer has its own visibility switch.
- Traffic counts and road coverage are cached in the browser for 24 hours. Refreshing the same map view reuses the cached data. New map areas and expired entries are fetched as needed.
- The browser remembers your map position, map style, theme, snapping mode, traffic sources and filter range. Waypoints are kept for the current page session.
- State query bounds are derived from [U.S. Census cartographic boundaries via US Atlas](https://github.com/topojson/us-atlas).
