# Rally Navigation Tool: architecture

This document describes the current `experiment/adaptive-junction-matching`
branch. Its junction and roundabout diagrams are experimental, and the route
hub described below is a future idea, not an implemented service. See the
[frontend](frontend.md), [API](api.md), and
[tulip generator](tulip-generator.md) documentation for details and limits.

## Purpose and scope

A rally organizer selects waypoints on a map, calculates a driving route,
inspects a roadbook, and can save the route as a local JSON file or print the
roadbook using the browser, including to PDF where supported. The roadbook
contains text, distances, and experimental tulip-style diagrams. Users must
verify every instruction and diagram against real road conditions and rules.

The current system has a browser frontend and a Node.js API. The API both
prepares routes and produces instruction and diagram data; there is no separate
public situation-generation API or server-side route storage. Accounts, route
sharing, and a hub remain future work.

## C4 level 1: system context

```mermaid
flowchart LR
    organizer["Person: Rally organizer<br/>Plans and exports routes"]
    app["Software system: Rally Navigation Tool<br/>Creates routes and roadbooks"]
    tiles["External: OpenStreetMap tile service<br/>Map display"]
    osrm["External: OSRM-compatible service<br/>Driving routes"]
    overpass["External: Overpass service<br/>OpenStreetMap road data"]
    nominatim["External: Nominatim-compatible service<br/>Approximate location names"]
    member["Future person: Community member<br/>Finds or shares routes"]
    organizer -->|"Plans route, saves JSON, prints roadbook"| app
    app -->|"Requests map tiles"| tiles
    app -->|"Requests driving routes"| osrm
    app -->|"Requests road geometry"| overpass
    app -->|"Reverse-geocodes start and finish"| nominatim
    member -.->|"Future: discovers and shares routes"| app
```

The same underlying OpenStreetMap data can support multiple roles, but services
may use different data versions. A route or turn instruction alone does not
reliably describe every road at a junction.

## C4 level 2: containers

```mermaid
flowchart LR
    user["Rally organizer"]
    subgraph system["Rally Navigation Tool"]
        web["Web application<br/>React + TypeScript in browser<br/>Map, route editor, roadbook,<br/>local JSON and browser printing"]
        api["API application<br/>Node.js + TypeScript<br/>Route preparation, instructions<br/>and diagram data"]
        hub["Future hub and storage<br/>Accounts, saved routes, sharing"]
    end
    tiles["OpenStreetMap tile service"]
    router["OSRM-compatible routing service"]
    roads["Overpass road data service"]
    names["Nominatim-compatible reverse geocoding"]
    user -->|"Uses web application"| web
    web -->|"POST /api/routes: waypoints"| api
    api -->|"Route, instructions and diagram data"| web
    web -->|"Map tiles"| tiles
    web -->|"Start and finish coordinates"| names
    api -->|"Driving-route request"| router
    api -->|"Junction and roundabout locations"| roads
    user -->|"Saves/opens JSON; prints roadbook"| web
    web -.->|"Future: manage and share routes"| hub
```

### Understanding the containers and providers

- **Web application:** React Leaflet displays the map and route. The browser
  renders returned tulip data as SVG, stores a versioned route snapshot in a
  local file, and uses the browser print dialog for printing or PDF output.
- **API application:** one Node.js service calls OSRM, generates instructions,
  and enriches supported diagrams with Overpass road geometry. It returns data,
  not rendered images. Its internal responsibilities are not separately
  deployed services.
- **Map display provider:** the frontend currently uses OpenStreetMap's public
  tile service. OpenStreetMap is the underlying geographic data; a tile
  service renders map images from such data.
- **Routing provider:** OSRM calculates a road-following path and maneuver
  details for the chosen waypoints. The default is the public OSRM demo;
  `OSRM_URL` can select another compatible service, including a self-hosted one.
- **Road data provider:** Overpass supplies OpenStreetMap ways and node
  geometry near reported junctions and roundabouts. These help identify other
  roads as well as the chosen route. The diagrams do not establish which
  physical roads are legal exits; access restrictions and signs are not
  depicted. `OVERPASS_URL` selects the service.
- **Reverse-geocoding provider:** the frontend uses Nominatim to obtain
  approximate start and finish names. `VITE_NOMINATIM_URL` can select a
  compatible endpoint at build time.

Public services have usage policies, availability, privacy and capacity
constraints; they are development defaults, not production commitments.
Self-hosting services also requires maintaining their data and operations.
See [frontend.md](frontend.md) and [api.md](api.md) for configuration,
attribution and privacy considerations.

## C4 level 3: API application components

This diagram zooms into the API. The boxes describe code responsibilities,
not independent services or a guarantee of interchangeable provider adapters.

```mermaid
flowchart TB
    web["External container: Web application"]
    router["External: OSRM-compatible service"]
    roads["External: Overpass service"]
    subgraph api["API application"]
        server["Server setup<br/>src/server.ts"]
        http["HTTP handler and OSRM integration<br/>src/app.ts"]
        instructions["Instruction and initial tulip generation<br/>src/instructions.ts + src/tulip.ts"]
        geometry["Road matching and diagram enrichment<br/>src/roadGeometry.ts"]
    end
    server --> http
    web -->|"POST waypoints"| http
    http -->|"Driving route request"| router
    router -->|"Route and maneuvers"| http
    http --> instructions
    instructions -->|"Instructions and initial diagram data"| http
    http --> geometry
    geometry -->|"Road geometry query"| roads
    roads -->|"OSM ways and nodes"| geometry
    geometry -->|"Enriched instructions or reasons"| http
    http -->|"Route, instructions and diagrams"| web
```

The frontend's `TulipDiagram.tsx` and `tulipGeometry.ts` render the results.
`src/roundaboutSources.ts` contains helpers for other preview approaches, but
the current Overpass-only flow does not use them. The API integrates providers
directly rather than exposing separate route and situation-generation endpoints.

## Current flow and contracts

1. The browser sends 2 to 50 ordered waypoints to `POST /api/routes`. The API
   validates them and requests a driving route and maneuver steps from OSRM.
2. The API validates the response, generates text instructions and initial
   diagram data, then queries Overpass for supported junctions and
   roundabouts. It matches available road geometry to the route; ambiguous or
   unavailable diagrams are withheld or carry an explanation.
3. The API returns route geometry, distance, duration and instructions,
   including diagram data or `null` and a reason. The browser displays the
   roadbook and renders the same view for browser printing.
4. An exported version 1 JSON file stores ordered waypoints, the route response
   and optional header metadata. Import validates the file and restores the
   snapshot without recalculating it. It does not contain a separate full
   intersection-context collection, map-data version or generation timestamp.
   Missing header locations can cause reverse-geocoding requests on import.

The API uses GeoJSON `[longitude, latitude]` coordinates, metres and seconds;
request waypoints use named latitude and longitude fields. See
[api.md](api.md) for the actual HTTP contract and [frontend.md](frontend.md)
for file and print behavior.

## Handling real road networks

- OSRM reports maneuvers, not necessarily every intersection on the route.
  Overpass data can be incomplete, and its map version may differ from OSRM's.
- A crossing on a map is not automatically a connected junction. Complex
  junctions, roundabouts, road restrictions, grade separation and closely
  spaced roads can be difficult to represent accurately.
- Unmatched diagrams are not replaced with guessed road arms. A missing warning
  does not guarantee correctness; check all diagrams, exits and instructions
  before using a roadbook.
- Some non-driving path types are filtered using OSM tags, but physical roads
  with restricted access can still appear. The diagram is not a legal-access
  determination.
- Public infrastructure has limits and terms. Review provider policies,
  attribution, privacy and capacity before deployment. Saved routes can become
  stale; importing one does not regenerate its diagrams.

## Proposed future hub

Accounts, ownership, server-side route storage and deliberate private/public
sharing are not implemented. Whether the hub will extend the existing API or
be a separate service is undecided. Decide authentication, database,
moderation, access control, privacy and route lifecycle when scoping it; local
files should not depend on a particular user account.

## Deployment and open decisions

The API currently listens on loopback and does not serve the frontend. A
public deployment needs HTTPS and an appropriately configured reverse proxy,
plus review of access control, rate limits, monitoring and provider terms.
There is currently no authentication or API rate limiting.

Further decisions include production provider and hosting choices, how to
handle incompatible map versions, improvements to tulip and roundabout
representations, manual correction of situations, file-format migrations,
localization, print layout and future hub requirements. The
[decision record](documentation.md) explains why current choices were made.
