# Rally Navigation Tool

Planning-stage design for a web application that turns a road-following route
into a rallybook with tulip-style diagrams, instructions, and distances.

The proposed first version uses a TypeScript frontend and Node.js API. It
will include local route-file save/load and PDF export; accounts and route
sharing are future capabilities.

## Frontend preview

The initial frontend lets you add and remove waypoints on a map or by entering
coordinates. Reorder them by dragging the handles or focusing one and using
the up and down arrow keys. Map marker numbers reflect their order. Waypoints
are kept in memory only. Select 2 to 50 waypoints and calculate a driving
route to see it on the map, with its distance and estimated duration.
Changing the waypoints clears the calculated route. Waypoints are snapped to
the road network by OSRM, so check the resulting route before use. Saving,
PDF export and rallybook situations are not implemented yet.

With Node.js 20.19 or later on the 20.x line, or Node.js 22.12 or later,
and npm installed:

Start the route API in one terminal:

```sh
cd api
npm ci
npm run build
npm start
```

In another terminal, start the frontend:

```sh
cd frontend
npm ci
npm run dev
```

Open the address printed by Vite. The development server proxies `/api` requests
to the API on `127.0.0.1:3000`. Run `npm run build` in either directory to
type-check and build it; run `npm test` in `api` for API tests.

The API uses `https://router.project-osrm.org/` by default for development.
Set `OSRM_URL` to a trusted OSRM-compatible server URL to use another instance
(for example, `OSRM_URL=http://127.0.0.1:5000 npm start`). `PORT` changes
the API listening port; update the Vite proxy when using a different port.
The API listens on loopback; a production deployment needs a reverse proxy
that serves the frontend and forwards `/api` to the API. Configure a suitable
OSRM server for production: the public demo is shared, has usage restrictions,
and offers no availability guarantee. See the [OSRM usage policy](https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy)
and verify the current provider's terms, attribution, coverage, capacity, and
cost before deployment. Both the API and routing service receive waypoint
coordinates when a route is calculated.

`POST /api/routes` accepts `{"waypoints":[{"latitude":52.1,"longitude":5.2},{"latitude":52.2,"longitude":5.3}]}`
and returns a GeoJSON LineString in `geometry` (coordinates are
`[longitude, latitude]`), `distance` in metres, and `duration` in seconds.
Invalid requests return a JSON `error` with HTTP 400 or 413, missing routes
return 422, and routing-provider failures return 502.

The preview uses OpenStreetMap's public tile service; review
its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
and choose an appropriate provider before production use.

- [Architecture and C4 diagrams](docs/architecture.md)
- [Documentation guide and decision record](docs/documentation.md)
