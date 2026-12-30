# Route calculator API

The Node.js and TypeScript API calculates **driving routes** through ordered
waypoints using an OSRM-compatible server. It returns route geometry,
distance, duration, English text instructions for OSRM maneuvers, and
preliminary tulip data for supported junctions. It does not save
routes or export PDFs. See [tulip-generator.md](tulip-generator.md) for its
contract and important limitations, and [architecture.md](architecture.md) for the
broader planned design and [frontend.md](frontend.md) for the map application.

## Run locally

Use Node.js 20.19 or later on the 20.x line, or Node.js 22.12 or later, and
npm. From the repository root:

```sh
cd api
npm ci
npm run build
npm start
```

The API listens on `127.0.0.1:3000` by default. `npm run build` compiles the
TypeScript to `api/dist`; rerun it after changing API code before restarting.
Run `npm test` in `api` to build and run the API tests against a local mock
OSRM server. The tests do not establish availability of the live provider.

### Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | API listening port, an integer from 1 to 65535. |
| `OSRM_URL` | `https://router.project-osrm.org/` | Base URL of a trusted OSRM-compatible server; path prefixes are supported. |
| `OVERPASS_URL` | `https://overpass-api.de/api/interpreter` | Trusted Overpass interpreter endpoint used for experimental junction road geometry. |

For example, after building, start the API with a local OSRM service:

```sh
OSRM_URL=http://127.0.0.1:5000 npm start
```

`OSRM_URL` must be an HTTP(S) URL without credentials, a query string, or a
fragment; `OVERPASS_URL` follows the same restriction. The API reads them
from its environment, not from requests. For each route this experimental
branch sends up to 40 junction coordinates and up to 40 roundabout entry/exit
pairs to Overpass in an initial 50-metre-radius query. Unmatched junctions may
be queried once more with a 100-metre radius. Each request has its own timeout
and size limit, so an expanded lookup can increase latency and provider load.
The provider can see those locations and
your server's IP address. Do not use the public service for routes whose
locations must remain private. Overpass
may rate-limit or be unavailable; lookup is bounded by a 10-second timeout
and a 2 MB response limit. If geometry is missing or cannot be matched
reliably, the affected diagram is unavailable with an explanation; the route
and text instructions can still be returned. Public service availability and
usage policies apply; use an appropriate self-hosted endpoint for heavier use.
If `PORT` changes, update the frontend development proxy or deployment
configuration to match; see [frontend.md](frontend.md).

## Calculate a route

`POST /api/routes` accepts a JSON body containing an ordered `waypoints`
array. Provide 2 to 50 points. Each point must have numeric, finite `latitude`
and `longitude` values in decimal degrees, within -90 to 90 and -180 to 180
respectively. The request body is limited to 16,384 bytes.

```sh
curl -X POST http://127.0.0.1:3000/api/routes \
  -H 'Content-Type: application/json' \
  -d '{"waypoints":[{"latitude":52.1,"longitude":5.2},{"latitude":52.2,"longitude":5.3}]}'
```

A successful response has HTTP status `200` and this shape (values are
illustrative, not a real route):

```json
{
  "geometry": {
    "type": "LineString",
    "coordinates": [[5.2, 52.1], [5.3, 52.2]]
  },
  "distance": 1200,
  "duration": 90,
  "instructions": [
    {
      "text": "Start the route.",
      "type": "depart",
      "location": [5.2, 52.1],
      "distanceFromStart": 0,
      "distanceToNext": 1200,
      "warning": false,
      "tulip": null,
      "diagramReason": "The start or finish travel bearing is missing or invalid."
    },
    {
      "text": "Arrive at the destination.",
      "type": "arrive",
      "location": [5.3, 52.2],
      "distanceFromStart": 1200,
      "distanceToNext": 0,
      "warning": false,
      "tulip": null,
      "diagramReason": "The start or finish travel bearing is missing or invalid."
    }
  ]
}
```

The geometry is a GeoJSON LineString: each coordinate is
`[longitude, latitude]`, unlike the named fields in the request. Distance is
in metres and duration is the OSRM estimate in seconds. Neither is a
guarantee of actual travel conditions.

Instructions are ordered OSRM steps across all route legs, including departure
and arrival. The arrival and departure at each intermediate waypoint are
combined into one `checkpoint` instruction. An immediately consecutive
`roundabout`/`exit roundabout` or
`rotary`/`exit rotary` pair is also combined into one instruction at the entry.
Its `distanceToNext` includes both step distances. Other intervening maneuvers
are preserved. `location` uses `[longitude, latitude]`;
`distanceFromStart` and `distanceToNext` are metres along the route, derived
from OSRM step distances. `type` is the OSRM maneuver type or `checkpoint`.
A `warning` of `true` means the maneuver requires verification; diagram
limitations and failures are described separately in `diagramReason`.
Unknown turns are not silently invented. `tulip`
is diagram data or `null` when no diagram is available. `diagramReason` is
`null` or a human-readable warning or explanation of why a diagram is
unavailable or incomplete; see
the [tulip generator documentation](tulip-generator.md).
On this experiment branch, road diagrams use Overpass
geometry and OSRM route matching. A roundabout tulip contains `topology`;
unmatched or unavailable diagrams are `null` with an explanation.
Mapped topologies may also include `pairedArms` or `groupedArms`, groups of
arm indices that can be displayed as single schematic roads; the original
arms remain in the response. Conflicting directions can instead produce a
`kind: "complex-junction"` diagram with connected roads and the selected
route, when the mapped route can be matched reliably.

Every successful response includes a non-empty `instructions` array. Each
instruction has a string `text` and `type`, a two-number `location`, finite
non-negative numeric distances, a boolean `warning`, a `tulip` field, and a
`diagramReason` field. The frontend accepts older responses without
`diagramReason` and displays a generic warning instead.
The frontend checks
these fields as well as the geometry, distance, and duration before displaying
the route.

### Errors

Errors are JSON objects with an `error` message. Clients should not treat an
error as a route.

| Status | Meaning |
| --- | --- |
| `400` | Invalid JSON, waypoint count, or coordinates. |
| `404` | Unknown endpoint. |
| `405` | Method other than POST on `/api/routes`; the response includes `Allow: POST`. |
| `413` | Request body exceeds 16,384 bytes. |
| `422` | OSRM reports `NoRoute` or `NoSegment`: no route was found or a point could not be matched to the road network. |
| `502` | The provider is unavailable, times out, rejects the request, or returns unusable data. |
| `500` | Unexpected API error. |

For example:

```json
{"error":"No driving route could be found for these waypoints."}
```

### Checking a response locally

The frontend message **"The route API returned invalid data."** means that a
successful response did not match the shape the frontend expects. It does not
by itself identify the cause. One possibility is an older API process still
returning a route without `instructions`.

To check your setup:

1. Make sure both frontend and API are running from the intended version of
   the code. If the API code changed, stop its running process, then run
   `npm run build` and `npm start` in `api`. The API runs compiled files from
   `dist`, so restarting without rebuilding can still run old code.
2. Send the example `curl` request above to the API. On a successful response,
   check for `geometry`, `distance`, `duration`, and the non-empty
   `instructions` array shown in the example. If the API returns an error
   instead, use its HTTP status and `error` message in the table above.
3. If the direct API response has the expected shape but the frontend still
   reports invalid data, inspect the browser's Network tab for the
   `POST /api/routes` response. Confirm it came from the intended API and
   compare its fields with the example. The development proxy target is
   configured in `frontend/vite.config.ts`.

## How it works

1. `src/server.ts` validates configuration and starts the HTTP server on
   loopback. `src/app.ts` implements the HTTP handler and route calculation.
2. The API validates the incoming JSON before contacting OSRM. It converts
   each point to OSRM's `longitude,latitude` order, preserving waypoint order.
3. It requests `route/v1/driving` with `overview=full`,
   `geometries=geojson`, and `steps=true`. A ten-second timeout is applied
   to the provider request.
4. It checks the provider response. `src/instructions.ts` validates each leg
   and generates text from its OSRM maneuvers, including roundabout exits when
   supplied. `src/roadGeometry.ts` requests Overpass roads and enriches supported
   diagrams or supplies a reason when matching fails. The API returns the
   validated first route, its instructions and diagram data. Invalid or failed
   OSRM responses are reported explicitly rather than producing a route.

OSRM snaps waypoints to its road network. Its driving profile and available
map data determine the route, which may not exactly pass through the selected
coordinates. Verify the resulting route, access restrictions, and current road
conditions before using it. OSRM chooses which maneuvers to report, so these
instructions do not include every intersection. They are an early preview,
not a validated rallybook. The API does not currently return snapped points,
complete intersection topology or verified roundabout diagrams.

## Provider, privacy, and deployment considerations

- OSRM is open-source software, but a hosted server may have its own costs
  and usage terms. The default public demo is shared and has usage restrictions
  and no availability guarantee. It is a development default, not a
  production service commitment. Consult the current
  [OSRM usage policy](https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy)
  and the chosen server's own terms, coverage, capacity, and attribution
  requirements before deployment.
- Route coordinates are sent to both this API and the configured OSRM server
  when the user calculates a route. Consider provider logging, privacy,
  retention, and data-processing requirements when choosing a service.
- The API listens only on `127.0.0.1` and does not serve the frontend. A
  deployment needs an appropriately configured HTTPS reverse proxy that
  serves the frontend and forwards `/api` requests to the API. Review access
  controls, request limits, monitoring, and provider limits before making it
  public; the current code does not implement authentication or rate limiting.
- The API currently integrates OSRM directly in `src/app.ts`. If replacing the
  provider, preserve or intentionally version the public response contract,
  recheck coordinate order and units, handle failures, and update the tests
  and documentation. Intersection data needs separate design; a route line
  alone does not reliably describe all junction branches.
