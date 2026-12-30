# Tulip generator

This experiment uses OSRM for routing, maneuver locations, and the selected
incoming and outgoing directions. It uses OpenStreetMap ways retrieved through
Overpass for the roads in intersection diagrams. For connected junctions it
also uses the OSRM step geometry to identify the path through mapped roads.
It does not use bearing-only fallbacks or the Combined/OSRM roundabout previews.
Start, finish, and checkpoint markers remain schematic.

These are experimental diagrams, not verified rallybook instructions. Check
every diagram and direction on the map before use, particularly when making
a printed roadbook. Physical roads are not necessarily legal exits; access
restrictions, lane markings, and signage are not depicted. OSRM and Overpass
may use different versions of OpenStreetMap.

Ways tagged as cycleways, footways, paths, steps, pedestrian ways, bridleways or
busways are excluded from junction and roundabout diagrams, as are driveways
tagged `access=private` or `access=no`. This relies on
OSM tags and does not determine legal vehicle access: other restricted physical
roads can still appear. If a route bearing cannot be matched after filtering,
the junction diagram remains unavailable rather than guessing.

## Junctions

The API attempts Overpass diagrams for OSRM turns, continues, road-name
changes, forks, ends of roads, merges, ramps, notifications, and
`roundabout turn` maneuvers when valid intersection bearings and route
indices are provided. This does not create instructions for junctions OSRM
does not report. Unknown maneuvers remain unavailable rather than guessing.

The matcher finds a unique nearby OSM junction, follows each connected road
until it reaches a branch or 24 metres, and samples each arm into six
segments. It includes roads connected in Overpass even if OSRM did not
report them. It matches OSRM bearings to the mapped arms, including the
selected entry and exit. If the initial directions cannot all be matched, it
also checks directions along each sampled curved arm, accepting only unique,
one-to-one matches. Chains of nearby shape nodes are allowed, but separate
nearby junctions or disconnected nodes remain ambiguous. This heuristic does
not prove that a match is correct. Diagrams that use it carry a visible
verification warning.

The initial Overpass query searches within 50 metres. Junctions that remain
unmatched are retried together once at a radius of 100 metres; already matched
junctions and roundabouts are not retried. A wider query may add useful data,
but may also add ambiguity, increase latency and use more provider resources.
Diagrams matched using the wider query also carry a verification warning.
Each query has its own timeout and response size limit. A failed retry leaves
the affected diagram unavailable and reports the failure.

A road that stops early at a mapped branch or data
boundary is drawn only as far as the mapped geometry permits;
the generator does not guess the continuation. If data is missing, an arm is
under three metres, a junction or match is ambiguous, or the provider fails,
the diagram is unavailable and `diagramReason` explains why. No straight
bearing-only arms are substituted.
OSM data itself may still be incomplete.

For newly calculated routes, the API also compares the displayed incoming and
outgoing end directions with the OSRM maneuver. If they conflict, it attempts
to match the route's step geometry to connected mapped road nodes and draw
nearby junctions together. The thicker line shows the selected route from the
dot to the arrow. Outward road stubs are limited to twelve metres to reduce visual clutter;
mapped connections to nearby branches and the selected route remain intact.
Where a thin road crosses the route away from drawn road and route vertices,
the renderer may add a small white gap under the route to distinguish the
crossing. Near a possible junction or another nearby road it leaves the lines
joined rather than assuming that they are disconnected. The gap depends on the
available mapped geometry and does not establish road access or a
grade-separated crossing.
The matching requires uniquely connected nodes and a complete
route beyond the junction; it does not guess missing connections. If matching
fails or the resulting direction still conflicts, the diagram is suppressed.
This is not proof that the diagram is correct: curved roads and complex
junctions can still lead to false positives or missed conflicts. Previously
exported JSON retains its saved diagrams without being rechecked on import.
Check all instructions before printing.

U-turns are not yet represented by Overpass diagrams: OSRM can identify the
same road for entry and return, which cannot safely be shown as two separate
roads by the current matcher. They remain marked for verification. Hairpin
bends are not automatically detected.

## Roundabouts

Consecutive OSRM roundabout entry and exit steps are combined. The API uses
Overpass to reconstruct a closed ring and connected roads, using the OSRM
route to identify entry, exit, and traversal direction. If these cannot be
matched reliably, no diagram is shown and the reason is reported. The
roundabout is shown as a circle with straight radial arms at the approximate
positions where mapped roads connect; it is not to scale and does not depict
road curvature. Roads sharing a connection may be spread apart slightly for
legibility. A grouped road is drawn in the average outward direction of its
mapped carriageways when all have enough aligned geometry; otherwise its
position is based on their ring connections. Opposite one-way carriageways
with the same road name or reference and nearby connections may be paired
when their geometry is parallel or they rejoin within 80 metres. If one
direction is untagged, pairing additionally requires both parallel geometry
and a shared node. Closely aligned, same-direction carriageways with the same
name or reference may also be grouped before pairing with an opposite
carriageway. Same-direction candidates need at least 20 metres of aligned
geometry. This is a geometric heuristic and can mistake separate roads for
lanes of one road; verify the result against the map. Entry and exit are never
grouped together. Tracing follows matching
roads through crossings with cycle paths, but stops at ambiguous road
branches. A long mapped segment is sampled up to the 80-metre limit; its
far endpoint is not assumed to be reachable within that limit. Uncertain
pairs remain separate. The diagram reason reports road arms that could not be
drawn; short arms and unpaired one-way roads do not produce individual warnings.
Nearby lines may represent separate roads or unmerged carriageways.

## Response and limits

For ordinary junctions, `tulip.bearings` contains mapped arm directions,
`incoming` and `outgoing` are indices into those arms, and each aligned
`arms` entry contains `source: "openstreetmap"` and six east/north sample
points. Connected-junction diagrams use `kind: "complex-junction"` with
`roads` and the selected `route` as east/north polylines. Roundabouts contain `topology`, including a ring, connected arms,
selected arm indices and optional `pairedArms` or `groupedArms`. A `null` tulip means the
diagram is unavailable, not that no junction exists. `diagramReason`
contains the limitation or failure reason. Markers use `kind: "marker"`.

The API sends up to 40 junction coordinates and up to 40 roundabout entry
and exit pairs in the initial Overpass query; the retry covers only unmatched
junctions. See [api.md](api.md) for provider
configuration, privacy, and service limits. Rebuild and restart the API after
changing it. Run `npm test` in `api`, and `npm test` plus `npm run build` in
`frontend` when modifying these diagrams.
