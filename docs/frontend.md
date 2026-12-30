# Frontend

The React and TypeScript frontend displays an OpenStreetMap-based map and
lets users select, reorder, and remove waypoints. It requests a driving route
from the [route calculator API](api.md) and displays the route, distance,
estimated duration, and text instructions.

## Run locally

Use Node.js 20.19 or later on the 20.x line, or Node.js 22.12 or later, and
npm. Start the API separately as described in [api.md](api.md), then run the
frontend from the repository root:

```sh
cd frontend
npm ci
npm run dev
```

Open the address printed by Vite. Run `npm run build` in `frontend` to
type-check and create the production files in `frontend/dist`.

Vite proxies `/api` requests to `http://127.0.0.1:3000` during development.
If the API's `PORT` is changed, update the proxy in `frontend/vite.config.ts`.
The development proxy is not a production server configuration.

## Using the map

- Click the map or enter decimal-degree coordinates to add waypoints.
- The first point is Start (`S`), the last is Finish (`F`), and intermediate
  checkpoints are numbered from 1. The map markers and sidebar badges match
  these labels. A single point is labelled Start (`S`).
- Drag a waypoint's dotted handle to reorder it, or focus the handle and use
  the up and down arrow keys. Remove individual points or clear them all.
- With 2 to 50 waypoints, select **Calculate driving route**. The map shows
  the route with its distance and estimated duration. Changing the waypoint
  list clears the displayed route; calculate again to see the new route.
- After calculating, select **Show route instructions** to open a popup with
  numbered maneuvers, total distance from the start, partial distance since
  the preceding instruction, distance to go, and early tulip diagrams for
  supported junctions. Unavailable diagrams have empty direction cells and
  an explanation when available, with a generic warning for older API versions.
  On this experiment branch, intersection and roundabout diagrams use
  mapped Overpass roads; diagrams are unavailable when matching is uncertain.
  A subdued notice below the roadbook explains that instructions are
  computer-generated and real-world signs, rules and conditions take
  precedence. Individual warnings highlight known missing diagram information;
  no warning does not guarantee that a diagram matches the real world.
  The header has a logo placeholder, an editable route title, and start and
  finish names. The title is retained when you leave the field and saved in
  JSON; it is not stored across page reloads without exporting. The header
  also appears on printed and PDF roadbooks.
  U-turn diagrams are unavailable. Roundabouts use a schematic circle and
  straight radial roads; supported same-direction and opposite carriageways
  may be grouped as one line. These diagrams remain experimental, so verify
  every exit before producing a roadbook.
  The first partial distance is zero.
  Distances are displayed in kilometres to two decimal places. Distance to go
  is the route's total distance minus the cumulative step distance, limited
  to zero to account for provider rounding. Close the popup with the
  **Close** button or Escape. Unrecognized maneuvers are marked for verification.
- In the instructions popup, **Export > JSON** downloads the route, ordered
  waypoints, instructions and diagrams. **Export > PDF / Print** opens the
  browser print dialog: choose a printer or **Save as PDF**. The print layout
  contains the instructions and diagrams, not the map.
  The JSON filename uses the route title, or `rally-route.json` when empty;
  the print dialog uses the title as a suggested PDF name when available.
- Use **Load saved route** in the sidebar to restore an exported JSON file,
  including waypoints and instructions, without requesting a new route. An
  invalid or unsupported file leaves the current route unchanged. Files are
  limited to 10 MB for both import and export. If saved start or finish names
  are missing, their route coordinates are sent to the reverse-geocoding
  service on import. Imported data can be out of date; check it before driving.
- Routes remain in memory until exported and are lost on reload. See
  [tulip-generator.md](tulip-generator.md) for diagram limitations.

OSRM may snap selected points to nearby roads; check the resulting route and
road conditions before use. The map reports tile loading errors, while route
errors are shown alongside the calculate button.

## How it works

`src/App.tsx` owns waypoint order and route state. React Leaflet displays the
map, waypoint markers, and the calculated route. When the user
requests a route, the frontend sends the waypoint coordinates to
`POST /api/routes`, validates the response, and converts its GeoJSON
`[longitude, latitude]` coordinates to Leaflet's `[latitude, longitude]`
order. Changes to the waypoints clear the route and cancel an in-flight
request so an outdated result is not shown. See [api.md](api.md) for the
endpoint contract and units. The instructions popup uses the instructions
returned with the route; opening it does not make another API request.
JSON exports use a `rally-navigation-route` format identifier and version 1;
they contain the route response, waypoint coordinates, and optional header
metadata. Older version 1 files without a header remain supported. Import
validates route data using the same validation used for API responses.

The preview loads tiles from OpenStreetMap's public tile service and shows
OpenStreetMap and OSRM attribution on the map. Review the
[tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
and choose an appropriate provider before production use. When calculating a
route, waypoint coordinates are sent to the API and its OSRM provider.
On this branch, up to 40 junction coordinates and 40 roundabout entry/exit
pairs are also sent to the configured Overpass service. An expanded lookup
may send unmatched junction locations a second time; see [api.md](api.md).
The frontend sends the snapped start and finish coordinates to the public
Nominatim reverse-geocoding service to obtain approximate city and street
names. Results depend on OSM data and should be checked. Failed lookups are
shown in the popup and can be retried; saved names are restored from JSON.
The `VITE_NOMINATIM_URL` environment variable can override the reverse
endpoint at build time. The public service has a shared usage limit and is
not appropriate for heavy traffic; see its
[usage policy](https://operations.osmfoundation.org/policies/nominatim/).
