# Rally Navigation Tool: architecture draft

Status: proposed design, not an implementation. Last updated: 2026-12-22.

The map frontend and driving-route API now include text maneuvers and an
early tulip preview for supported OSRM junctions. The diagrams describe the
broader target architecture; complete intersection context, rallybook exports,
and the future hub are not yet implemented. See the
[tulip generator documentation](tulip-generator.md) for limitations and
the [API documentation](api.md) for the current route
contract and setup, and the [frontend documentation](frontend.md) for the map.

## Purpose and scope

The initial web application lets a rally organizer choose points on an
OpenStreetMap-based map, calculate a road-following route, inspect a rallybook,
download and reopen an editable route file, and export the rallybook to PDF.
The rallybook contains tulip-style intersection diagrams, short instructions,
and distances. The application uses TypeScript and Node.js. It assumes an
online connection and can use suitable free third-party services.

The first release does not require user accounts, server-side route storage, or
route sharing. A future hub can add accounts, stored routes, and sharing
without making the browser's local files dependent on a particular user account.
The diagrams below describe the intended first release; future elements are
explicitly marked.

## C4 level 1: system context

```mermaid
flowchart LR
    organizer["Person: Rally organizer<br/>Plans and exports routes"]
    app["Software system: Rally Navigation Tool<br/>Creates routes and rallybooks"]
    map["External system: Map display provider<br/>Map tiles or vector maps"]
    route["External system: Routing provider<br/>Road-following routes"]
    roads["External system: Road data provider<br/>Road topology and intersection data"]
    hub["Future external actor: Community member<br/>Finds or shares routes"]
    organizer -->|"Plans route, downloads file and PDF"| app
    app -->|"Displays map data"| map
    app -->|"Requests route geometry and metadata"| route
    app -->|"Requests road network data"| roads
    hub -.->|"Future: discovers and shares routes"| app
```

One provider may fulfill multiple roles, but routing directions alone cannot
be assumed to contain all branches needed for a tulip diagram.

## C4 level 2: containers

```mermaid
flowchart LR
    user["Rally organizer"]
    subgraph system["Rally Navigation Tool"]
        web["Web application<br/>TypeScript in browser<br/>Map, route editor, preview,<br/>local files and PDF"]
        api["API application<br/>Node.js + TypeScript<br/>Route preparation and<br/>situation generation"]
        hub["Future hub services and storage<br/>Accounts, saved routes, sharing"]
    end
    tiles["Map display provider"]
    router["Routing provider"]
    topology["Road data provider"]
    user -->|"Uses HTTPS"| web
    web -->|"HTTPS: route requests and<br/>intersection contexts"| api
    web -->|"HTTPS: map tiles/data"| tiles
    api -->|"HTTPS: routing requests"| router
    api -->|"HTTPS: road network data"| topology
    user -->|"Downloads/opens route file;<br/>downloads PDF"| web
    web -.->|"Future: manage and share routes"| hub
```

### Understanding the containers and providers

The proposed first version has a **web frontend** and one **Node.js API**.
The API prepares routes and generates situations. A route hub for accounts,
saved routes, and sharing is a future component; whether it is part of the
same backend or a separate service is not yet decided.

The three providers describe roles, not necessarily three separate services:

- **Map display provider:** supplies the tiles or map data displayed in the
  frontend. OpenStreetMap provides the underlying geographic data; a tile
  service can render that data for display.
- **Routing provider:** calculates a road-following path between selected
  waypoints. An existing engine such as OSRM can do this using OpenStreetMap
  data. It can be accessed as a service or self-hosted; self-hosting also
  requires operating the engine and maintaining its road data.
- **Road data provider:** supplies road-network information around the route,
  such as connected roads, their directions, and known restrictions. This
  helps identify intersection arms for the tulip diagram; a route or turn
  instruction alone may not describe all the other roads at a junction.

For example, at a four-way junction, the routing provider identifies the
route's chosen exit, while road data helps describe the other arms to draw.
The roles may use the same OpenStreetMap data, and one service may fulfill
multiple roles if it provides enough compatible information. Providers have
not yet been selected; external services are not mandatory, although
self-hosting introduces operational responsibilities.

The browser generates the PDF from the same structured situations used in the
preview, using a suitable browser-side library. The API returns diagram geometry,
not an opaque image; the frontend draws the tulips for display and export.
A future implementation could move PDF generation behind an API without
changing the route domain model.

## C4 level 3: API application components

This C3 diagram zooms into the **API application** container. Component
boundaries are conceptual; they need not become separate deployable services.

```mermaid
flowchart TB
    web["External container: Web application"]
    router["External: Routing provider"]
    roads["External: Road data provider"]
    subgraph api["API application: Node.js + TypeScript"]
        http["HTTP interface<br/>Validate requests and return errors"]
        routeService["Route preparation<br/>Coordinate routing and topology"]
        routeAdapter["Routing adapter<br/>Translate provider route"]
        roadAdapter["Road-data adapter<br/>Translate road graph"]
        match["Route/graph matching<br/>Find ordered intersection contexts"]
        situations["Situation generator<br/>Classify maneuvers and distances"]
        tulip["Tulip layout<br/>Produce normalized diagram geometry"]
    end
    web -->|"Waypoints; intersection contexts"| http
    http --> routeService
    routeService --> routeAdapter
    routeService --> roadAdapter
    routeService --> match
    routeAdapter --> router
    roadAdapter --> roads
    routeAdapter --> match
    roadAdapter --> match
    http --> situations
    situations --> tulip
    http -->|"Route, contexts, situations, warnings"| web
```

The matching and situation-generation responsibilities are separate: route
preparation determines which roads and intersections are involved; generation
turns a supplied context into a human-readable, renderable situation.

## Main flow and contracts

These are proposed logical contracts, not finalized HTTP schemas.

1. The browser sends an ordered list of waypoints to a route-preparation API.
   The API obtains a route from a routing provider, obtains compatible road
   topology, and matches the route to that topology. It returns route geometry,
   ordered intersection contexts, source/version metadata, and warnings.
2. The browser sends intersection contexts and relevant cumulative route
   distances to a situation-generation API. Each context needs a stable
   per-route identifier, location, incoming and chosen outgoing road, all known
   traversable arms, relevant road restrictions and confidence/completeness
   information. Source bearings must have a documented reference and units.
3. The generation API validates the input and returns ordered situations:
   context identifier, short instruction, cumulative distance, distance since
   the previous situation, normalized diagram geometry, and any warnings.
   Distances are measured along the routed path, not straight lines.
4. The browser displays the route and situations, then renders those same
   situations for PDF export. The PDF should include the route title, ordered
   tulips, instructions, and both cumulative and interval distances. A visible
   warning accompanies any incomplete or uncertain situation.
5. A versioned local file contains the route title, waypoints, route geometry,
   contexts, generated situations, source attribution/metadata, and generation
   timestamp. Opening a file validates its schema and version. Unsupported or
   malformed files produce an explicit error. The file is a snapshot; reopening
   does not silently re-route or regenerate it, as map data may have changed.

The final wire format and endpoint names are implementation decisions. Shared
TypeScript domain types help consistency, but runtime validation is required
for browser files and all external input.

## Handling real road networks

- Route geometry by itself does not reliably identify every intersection or
  alternative arm. The selected providers must supply enough compatible
  topology, or the feature must explicitly warn that a situation is incomplete.
- Match the route to road-network topology; a crossing drawn on a map is not
  automatically an intersection. Consider one-way restrictions, grade
  separation, roundabouts, closely spaced junctions, route direction, and
  duplicate or missing map data.
- For ambiguous or missing matches, do not invent branches or silently produce
  a confident instruction. Surface uncertainty in the preview and exported
  PDF; clearly identify situations needing manual verification.
- Tulips should have a documented incoming-direction convention and distinguish
  the chosen exit from other known arms. Geometry and text derive from the same
  normalized situation. The exact visual conventions need examples and user
  review.
- Treat provider coverage, accuracy, updates, rate limits, acceptable use,
  licensing and attribution as integration constraints. Public OpenStreetMap
  infrastructure is not an unlimited production API; select services whose
  published policies fit the intended traffic, or arrange suitable hosting.
  Keep map and data attribution visible as required, including in exported
  artifacts when applicable.
- This is a planning aid, not a guarantee of road legality or safety. Users
  should verify the route, restrictions and current road conditions.

## Proposed future hub

Add authentication, route ownership, server-side route storage, and explicit
private/public sharing. Start with private routes; publishing should require a
deliberate action. Reuse the versioned route model with ownership and sharing
metadata stored separately. Decide account provider, database, moderation,
privacy, access control, and route lifecycle when the hub is scoped. No hub
service is required for local-file workflows.

## Nonfunctional design considerations

- Deploy the browser and API over HTTPS; validate request sizes, coordinates,
  waypoint counts, file content, and provider responses. Avoid accepting
  arbitrary user-provided provider URLs.
- Design explicit validation, provider-unavailable, rate-limit, and
  incomplete-data errors. Never substitute a successful-looking rallybook for
  a failed route or missing intersection data.
- Avoid logging precise route coordinates unnecessarily. Opening a local
  snapshot should not automatically upload it; route calculations and
  situation-generation requests send the necessary route data to the API.
- Set accessible labels and keyboard controls where the selected map UI allows;
  present textual instructions alongside visual tulips.
- Test domain logic with small known road networks and expected situations,
  then exercise provider adapters with representative integration fixtures.
  Verify local-file round trips, validation, PDF content, attribution, and
  warnings. Provider integration should also be checked against real services
  in an appropriate test environment.

## Open decisions

- Exact map, routing, and topology providers and whether their data versions can
  be reliably matched; cost, terms, attribution, capacity, and coverage.
- Exact tulip conventions, roundabout representation, supported road types,
  unsupported-data behavior, and whether users can correct a situation.
- Route-file schema and migration policy, API schemas, distance units and
  language/localization, and PDF page layout.
- Hosting, framework/library choices, traffic assumptions, and operational
  monitoring.
- Future hub requirements, sharing permissions, privacy, moderation, and data
  retention.
