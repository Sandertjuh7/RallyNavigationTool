# Tulip generator

This is an early junction-diagram preview, not a verified rallybook. It uses
intersection data in the OSRM route response, normally derived from
OpenStreetMap. No independent comparison with current OpenStreetMap or
on-the-ground conditions is performed. Always verify the route and diagrams.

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
If both travel bearings are valid, the roundabout distance is positive, and
the normalized difference is at most 150 degrees, the API returns
`{"kind":"roundabout","turnAngle":90}` (the value is an example).
The frontend draws a circle with an entry and an approximate exit arrow, and
explicitly marks it incomplete. `warning` is true on these previews.
The positions are schematic and based on travel-bearing difference, **not**
measured attachment points. Other arms are omitted, so it does not depict the
complete junction and must not be used to count exits. Missing bearings,
zero-length traversal, near-U-turn directions, and unmatched entry/exit steps
leave the direction cell empty with a warning. A separate road-data integration
to verify and render all arms is not implemented.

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
  each supported maneuver. `api/src/instructions.ts` attaches the result to
  its instruction. The generator does not make separate provider requests.
- `frontend/src/tulipGeometry.ts` turns the bearings into invisible points
  and paths: one centre point and an endpoint for each reported arm, with a
  path connecting only those points. It rotates the incoming arm to the
  bottom while preserving relative angles. The incoming and outgoing indices
  identify the points for the visible start dot and arrow.
- `frontend/src/TulipDiagram.tsx` draws those paths and markers. The geometry
  points themselves are not displayed. Other diagram types use their existing
  renderers. The roadbook displays diagrams in the Direction column.
- Rotation preserves relative bearings, including oblique junctions. Straight
  arms are schematic: road curvature, widths, traffic signs, buildings,
  lanes, nearby junctions, and fine road geometry are not depicted. The point
  and path representation can be extended to multiple junctions or curves, but
  neither curves nor dual carriageways are detected or drawn yet. Additional
  reliable road geometry and topology are needed; do not infer them from
  bearings alone.

OSRM's processed road graph, routing profile, data age, and representation
can omit or simplify real-world or OSM features. Even a structurally valid
intersection is not proof of completeness or legal access; the API cannot
detect every such case. Junctions between OSRM instruction steps are not
separately added to the roadbook. Complete roundabout geometry and comprehensive
junction matching need further design.

## Testing and evolution

Run `npm test` in `api` for generator and response tests, and `npm test` and
`npm run build` in `frontend` for geometry tests and the renderer build.
When changing the API contract,
update frontend validation, both sets of documentation, and compatibility
considerations. To see API changes locally, rebuild the API with
`npm run build` in `api` and restart it. For provider behavior, test using
representative, appropriately licensed road data and independently verify
junction geometry before expanding support.
