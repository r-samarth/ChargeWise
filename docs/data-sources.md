# Data sources, provenance, and licensing

## 1. Data integrity policy

ChargeWise must distinguish:
- a record exists in the database;
- a listing is marked active/inactive;
- the station location is verified;
- station/connector operational status is verified;
- connector live availability is confirmed by a current authorized source.

These states are not interchangeable. Unknown occupancy/availability remains unknown. Do not infer live availability from a station's active flag, operator name, connector count, or last-known status.

Preserve source attribution, source identifiers, verification status, confidence score, and timestamps where the schema provides them. Never fabricate coordinates, connector types, power, pricing, opening hours, amenities, ratings, or live status.

## 2. Application station registry

The production Worker reads station data from D1. The repository also contains research and ingestion assets:
- `data/raw/`: retained raw inputs.
- `data/processed/`: cleaned analytical exports.
- `backend/app/integrations/seed_data.py` and OSM parsing assets: legacy ingestion/seed code.
- `backend/scripts/import_cloudflare_snapshot.py`: legacy PostgreSQL snapshot import path.
- `worker/src/regionsSnapshot.ts`: Worker region summary snapshot source.

Do not assume a CSV/notebook export is the live application registry. Verify the current D1 state and the data import provenance before publishing counts.

## 3. Static homepage map snapshot

Files:
- `frontend/public/data/india-stations-01.json`
- `frontend/public/data/india-stations-02.json`
- `frontend/public/data/india-stations-03.json`
- `frontend/public/data/india-stations-04.json`
- `frontend/public/data/india-stations-05.json`
- `frontend/public/data/india-stations-06.json`

Snapshot facts recorded at export:
- Export date: 19 Dec 2026.
- Total database records: 29,684.
- Active records: 27,291.
- Inactive records: 2,393.
- Each compact tuple contains display sequence, canonical ID, latitude, longitude, station name, city, state, and active flag.
- Display sequence is not the canonical station identifier.
- The snapshot is a point dataset, not an authoritative boundary map or live availability feed.

The homepage map downloads these static assets from the frontend origin. It does not fetch marker data from the Worker. Its raster map tiles are loaded from OpenStreetMap by default and therefore still require network connectivity. The map may show a static station snapshot while current backend APIs are unavailable.

### Refresh procedure

1. Confirm the intended source database and export date.
2. Query total, active, inactive, and coordinate-complete counts. Check duplicates and invalid/out-of-India coordinates.
3. Export stable station IDs and all required fields in deterministic order.
4. Generate six or appropriately sized chunks with consistent tuple schema and contiguous display numbers.
5. Validate each file parses, the total record count matches, IDs are unique, coordinates are valid, active/inactive counts match, and chunk boundaries do not overlap or omit records.
6. Update `DATA_PARTS`, `TOTAL_STATIONS`, tuple typing, and documentation together if the chunk count/schema/count changes.
7. Run frontend tests and production build. Inspect the map at national, state, and city zoom levels.
8. Commit snapshot and code/documentation atomically. Record the source and export date.

Do not label the dataset live or imply that all listed stations are open/operational.

## 4. Upstream sources and attribution

The repository's raw and processed data includes OpenStreetMap-derived station/amenity data and public Indian EV registration/market datasets. Other integration paths include:
- OpenStreetMap contributors / Overpass for volunteered geographic data.
- OSRM for road routing over OpenStreetMap-derived road data.
- Open-Meteo for elevation samples.
- Government/open-data and public market datasets retained for academic analysis.
- Operator public disclosures and official locator metadata where recorded in the data/research documentation.

Source-specific terms apply. OSM data is distributed under the Open Database License (ODbL); attribute OpenStreetMap contributors and review ODbL obligations for redistributed/derived databases. Open-Meteo and public routing endpoints have their own usage terms and service limits. Do not scrape proprietary operator apps/APIs or claim an official partnership without authorization.

Check the source's current license/terms at the time of a new ingestion. Historical retrieval dates in research files are not proof that the source remains current.

## 5. Data quality and public claims

- Counts must specify whether they refer to raw records, deduplicated sites, active listings, connector units, or live-operational stations.
- Do not combine these measures in one headline count.
- A dataset record with coordinates is not necessarily a unique physical site.
- Public map markers are static and may be stale.
- Vehicle specs and route energy calculations are estimates; show assumptions and limitations.
- A successful route calculation is not a guarantee that a station has a compatible, working, available connector at arrival time.
