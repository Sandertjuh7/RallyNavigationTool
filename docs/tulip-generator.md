# Tulip generator

This is an early junction-diagram preview, not a verified rallybook. It uses
intersection data in the OSRM route response, normally derived from
OpenStreetMap. No independent comparison with current OpenStreetMap or
on-the-ground conditions is performed. Always verify the route and diagrams.

## What is supported

For OSRM `turn`, `continue`, `end of road`, and `fork` maneuvers, the API
examines the first intersection of the maneuver step. A diagram is returned
only when the intersection location matches the maneuver and has at least
three distinct valid bearings, matching boolean entry flags, valid distinct
incoming and outgoing indices, and a permitted chosen exit. U-turns are not
supported. A missing, malformed, or unsupported situation yields `tulip: null`:
the frontend leaves the direction cell empty and displays a verification
warning. Roundabouts, rotaries, ramps, merges, and other
unsupported maneuvers are intentionally not drawn.

When OSRM provides consecutive roundabout entry and exit instructions, the API
combines them into one roadbook situation, including exit numbers such as 6.
The diagram remains empty with a warning: OSRM's travelled path does not
reliably contain all arms, and the separate OpenStreetMap road-data integration
needed to verify and render the whole roundabout is not implemented yet.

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

## How it works

- `api/src/tulip.ts` validates and extracts the first OSRM intersection from
  each supported maneuver. `api/src/instructions.ts` attaches the result to
  its instruction. The generator does not make separate provider requests.
- `frontend/src/TulipDiagram.tsx` rotates the incoming arm to the bottom,
  draws the reported arms as straight lines from the junction, places a dot
  on the incoming arm, and an arrowhead on the chosen outgoing arm. The
  roadbook displays it in the Direction column.
- Rotation preserves relative bearings, including oblique junctions. Straight
  arms are schematic: road curvature, widths, traffic signs, buildings,
  lanes, nearby junctions, and fine road geometry are not depicted.

OSRM's processed road graph, routing profile, data age, and representation
can omit or simplify real-world or OSM features. Even a structurally valid
intersection is not proof of completeness or legal access; the API cannot
detect every such case. Junctions between OSRM instruction steps are not
separately added to the roadbook. Real roundabout geometry and comprehensive
junction matching need further design.

## Testing and evolution

Run `npm test` in `api` for generator and response tests, and `npm run build`
in `frontend` to type-check the renderer. When changing the API contract,
update frontend validation, both sets of documentation, and compatibility
considerations. To see API changes locally, rebuild the API with
`npm run build` in `api` and restart it. For provider behavior, test using
representative, appropriately licensed road data and independently verify
junction geometry before expanding support.
