# Tulip generator

This is an early junction-diagram preview, not a verified rallybook. It uses
intersection data in the OSRM route response, normally derived from
OpenStreetMap, and experimentally matches nearby Overpass road geometry.
No independent on-the-ground verification is performed. Always verify the
route and diagrams.

## Experimental road geometry branch

On this feature branch, the first 40 junction diagrams per route attempt to
show road shape as six connected straight segments per arm, with five bend
points. The selected
route's approach and departure use OSRM step geometry when available; other
arms can use OpenStreetMap ways fetched from Overpass. The API sends junction
coordinates to the configured Overpass service in one request. It defaults to
the public `https://overpass-api.de/api/interpreter`; see [api.md](api.md)
for configuration, privacy, and service limits.

Arms are sampled every 4 metres, up to 24 metres from the junction. This is a
simplified preview, not an exact road drawing. A way is used only when there
is a unique nearby junction and an unambiguous bearing match. Adjacent shape
nodes can be ignored, and a road split into multiple OSM ways is followed
across connected nodes only while there is exactly one continuation. The
generator stops at branches and does not guess which road continues. Geometry that is
missing, too short, ambiguous, or cannot be retrieved is shown as a straight
bearing-only arm, with a warning and count. Selected arms take precedence
from OSRM; Overpass can fill missing selected arms too. Remaining junctions
beyond the lookup limit may still use OSRM geometry, with other arms straight.
Traffic restrictions are not depicted. OSRM and Overpass can use different
versions of OSM data, so even matched geometry is not guaranteed correct.
Markers and U-turns retain their schematic shapes, with the dot low and
horizontally centred and the initial approach pointing upward.

## What is supported

For OSRM `turn`, `continue`, `new name`, `end of road`, and `fork` maneuvers, the API
examines the first intersection of the maneuver step. A diagram is returned
only when the intersection location matches the maneuver and has at least
three distinct valid bearings, matching boolean entry flags, valid distinct
incoming and outgoing indices, and a permitted chosen exit. A straight
`continue` or `new name` maneuver also accepts two bearings, so a simple road
continuation can be drawn without inventing a joining road. When a third arm
is supplied it is included, including for a road joining from behind.
A missing, malformed, or unsupported situation yields `tulip: null`:
the frontend leaves the direction cell empty and explains why. Ramps, merges, and other
unsupported maneuvers are intentionally not drawn.

An OSRM U-turn on a supported junction maneuver receives a simple U-turn
symbol and a ⚠️ instruction. This is a generic schematic, not a depiction of
the junction: the side of the loop and surrounding roads are not verified.
The roadbook explicitly warns about this. A tight hairpin bend is not
necessarily an OSRM U-turn, and the application does not currently detect
such bends, insert instructions for them, or warn about them. A future design
could examine detailed route geometry for sustained, tight changes in
direction, then use measured geometry for a curve diagram and caution. That
requires careful thresholds and validation so ordinary bends are not mislabeled.

When OSRM provides consecutive roundabout or rotary entry and exit instructions,
the API combines them into one situation, including exit numbers such as 6.
It queries nearby OSM ways and attempts to find a single closed roundabout
ring, then matches the selected entry and exit roads by location and bearing.
For a unique, connected ring and unambiguous entry/exit match, the diagram
shows the mapped ring and every connected road arm found, including exits to
skip, including short stubs where the road data ends before the full sample
distance. The selected entry is marked with the dot and the chosen exit with
the arrow. The ring direction uses the OSRM roundabout-step geometry when
available. This is still experimental; check that each connection corresponds
to a real exit. If the
ring is missing, split ambiguously, not closed, or selected roads cannot be
matched, the Overpass version is unavailable with a reason.

On `experiment/roundabout-source-selector`, every roundabout row has a
source selector, initially **Combined**, with **Overpass** and **OSRM**
alternatives. OSRM's view shows only the driven arc and intersection bearings
reported on that arc; arms and entry/exit extensions are straight schematic
lines, and roads on the untraversed part may be missing. The Overpass view
shows the mapped ring and roads. The combined view uses the Overpass ring and
adds uniquely attachable OSRM arms that have no matching Overpass arm;
ambiguous matches are not silently drawn, and discrepancies are reported.
The mapped ring and connected arms are resized independently for legibility,
so distances and road shapes are schematic rather than to scale. Opposite
one-way arms with matching road names or references and sufficiently close,
parallel geometry may be drawn as one line; uncertain pairs remain separate.
Verify all road connections and the chosen route on the map.
The combined view is unavailable if either source is unavailable. Each
choice warns that the roads must be verified before producing a roadbook.
Source choices stay in memory while the route is displayed and reset when it
is recalculated or cleared. Printing/export and persistent choices are not
implemented; no diagram is automatically approved for a printed rallybook.

Start and finish receive a simple route arrow and a checkered flag when the
corresponding OSRM departure or arrival bearing is available. The arrow is
rotated to point upward, not north, and does not depict surrounding roads.
The checkered start flag is experimental.

An intermediate waypoint's arrival and departure are combined into one
checkpoint instruction. When their snapped coordinates match, the arrival
distance is zero, and valid travel bearings differ by no more than 45 degrees,
the diagram shows the route through the checkpoint with a red flag on each
side. The outgoing segment reflects the difference in bearings. This is a
schematic of the selected route, not a depiction of nearby road branches.
Larger changes, U-turns, missing bearings, or mismatched locations leave the
cell empty and display a verification warning rather than suggesting a
potentially wrong direction. Verify even diagrams that are displayed.

The API response includes this field on every instruction:

```json
{
  "tulip": {
    "bearings": [0, 90, 180, 270],
    "incoming": 2,
    "outgoing": 3
  }
}
```

`bearings` are OSRM's integer degrees clockwise from north, pointing outward
from the junction; `incoming` and `outgoing` are indices into that array.
`null` means a diagram is unavailable, not that no junction exists. Restricted
arms are retained as physical roads; the diagram does not distinguish them
from allowed arms and must not be used to infer which turns are legal.
Experimental junction tulips may also have an `arms` array aligned with
`bearings`: each entry is either `null` (straight fallback), or
`{"source":"osrm","points":[[0,4],[0,8],[1,12],[2,16],[4,20],[6,23]]}`.
Points are east/north offsets in metres from the junction, sampled outward
along the road at 4, 8, 12, 16, 20, and 24 metres of travel; `source` is
`osrm` or `openstreetmap`. The frontend also accepts the prior three-sample
format for compatibility with an older experimental API.
For start, checkpoint, and finish markers, `tulip` instead contains
`{"kind":"marker","marker":"checkpoint","turnAngle":10}` (with `marker`
set to `start`, `checkpoint`, or `finish`). `turnAngle` is the clockwise
difference between arrival and departure travel bearings in degrees; start
and finish use zero.
An explicit U-turn uses `{"kind":"uturn"}`. `diagramReason` is a human-readable
explanation when a diagram is unavailable or intentionally incomplete, and
otherwise `null`. It describes the first check that prevented generation;
fixing it may reveal another issue.

## How it works

- `api/src/tulip.ts` validates and extracts the first OSRM intersection from
  each supported maneuver. `api/src/instructions.ts` attaches the result and
  sampled OSRM step geometry to its instruction. `api/src/roadGeometry.ts`
  fetches and matches Overpass ways for missing arms and builds roundabout
  ring/exit topology when the OSM data contains a unique closed ring.
- `frontend/src/tulipGeometry.ts` turns sampled arm geometry into invisible
  points and paths, or uses a straight bearing-only path when geometry is
  unavailable. It places the incoming dot horizontally centred near the
  bottom and rotates the whole geometry so the first approach segment points
  upward. It uniformly scales the geometry to fit, raising the dot when
  necessary to keep roads visible. This preserves relative geometry; the
  junction itself is not necessarily in the centre. The incoming and outgoing
  indices identify the start dot and arrow.
- `frontend/src/TulipDiagram.tsx` draws those paths and markers. The geometry
  points themselves are not displayed. Other diagram types use their existing
  renderers. The roadbook displays diagrams in the Direction column.
- Rotation preserves relative bearings, including oblique junctions. These
  sampled polylines do not depict road widths, traffic signs, buildings,
  lanes or nearby junction topology. Dual carriageways and hairpin bends
  are not detected. Do not infer them from bearings alone.

OSRM's processed road graph, routing profile, data age, and representation
can omit or simplify real-world or OSM features. Even a structurally valid
intersection is not proof of completeness or legal access; the API cannot
detect every such case. Junctions between OSRM instruction steps are not
separately added to the roadbook. Roundabout arms not represented by OSM ways
near the query locations will not appear in the full-context diagram.

## Testing and evolution

Run `npm test` in `api` for generator and response tests, and `npm test` and
`npm run build` in `frontend` for geometry tests and the renderer build.
When changing the API contract,
update frontend validation, both sets of documentation, and compatibility
considerations. To see API changes locally, rebuild the API with
`npm run build` in `api` and restart it. For provider behavior, test using
representative, appropriately licensed road data and independently verify
junction geometry before expanding support.
