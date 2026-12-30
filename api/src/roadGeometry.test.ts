import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { complexJunction, enrichRoadGeometry, matchOsmArms, overpassJunction, roundaboutTopology, routeArm } from './roadGeometry.js';
import { generateInstructions } from './instructions.js';

const origin: [number, number] = [5, 52];
const point = (east: number, north: number): [number, number] =>
  [origin[0] + east / (111320 * Math.cos(origin[1] * Math.PI / 180)), origin[1] + north / 111320];
const north = [origin, point(0, 10), point(3, 20), point(8, 30)];
const south = [origin, point(0, -10), point(-2, -20), point(-5, -30)];
const east = [origin, point(10, 0), point(20, 2), point(30, 5)];
const tulip = { bearings: [0, 90, 180], incoming: 2, outgoing: 0 };

test('samples route geometry outward and rejects insufficient or mismatched geometry', () => {
  const arm = routeArm(origin, { type: 'LineString', coordinates: [...south].reverse() }, true, 180);
  assert.equal(arm?.source, 'osrm');
  assert.equal(arm?.points.length, 6);
  assert.ok((arm?.points[5][0] ?? 0) < -1);
  assert.ok(Math.abs(Math.hypot(...(arm?.points[0] ?? [0, 0])) - 4) < 0.01);
  assert.ok(Math.hypot(...(arm?.points[5] ?? [0, 0])) <= 24.01);
  assert.equal(routeArm(origin, { type: 'LineString', coordinates: north }, false, 180), null);
  assert.equal(routeArm(origin, { type: 'LineString', coordinates: north.slice(0, 2) }, false, 0), null);
});

test('matches unselected OSM road shapes uniquely by node and bearing', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8, 9, 10], geometry: east },
  ];
  const arms = matchOsmArms(origin, tulip, ways);
  assert.deepEqual(arms.map((arm) => arm?.source), ['openstreetmap', 'openstreetmap', 'openstreetmap']);
  assert.ok((arms[1]?.points[5][1] ?? 0) > 0);
  assert.equal(matchOsmArms(origin, tulip, [...ways, { nodes: [1, 11, 12, 13], geometry: east }])[1], null);
  assert.ok(matchOsmArms(origin, tulip, [...ways, { nodes: [99, 100], geometry: [point(2, 0), point(30, 0)] }]).every((arm) => arm === null));
});

test('includes Overpass-only arms and rejects ambiguous selected routes', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8, 9, 10], geometry: east },
  ];
  const mapped = overpassJunction(origin, { bearings: [0, 180], incoming: 1, outgoing: 0 }, ways);
  assert.ok(mapped);
  assert.equal(mapped.arms?.length, 3);
  assert.ok(mapped.arms?.every((arm) => arm?.source === 'openstreetmap'));
  assert.ok(Math.abs(mapped.bearings[mapped.incoming] - 180) < 20);
  assert.ok(mapped.bearings.some((value) => value === 90));
  assert.equal(overpassJunction(origin, { bearings: [0, 180], incoming: 1, outgoing: 0 },
    [...ways, { nodes: [1, 11, 12, 13], geometry: north }]), null);
});

test('matches all supplied Coo to Spa junctions', () => {
  const { ways, steps } = JSON.parse(readFileSync(new URL('../src/fixtures/coo-spa-junctions.json', import.meta.url), 'utf8')) as {
    ways: { id: number; nodes: number[]; geometry: [number, number][]; tags: Record<string, unknown> }[];
    steps: { maneuver: { location: [number, number] }; intersections: {
      bearings: number[]; in: number; out: number;
    }[] }[];
  };
  const results = steps.map(({ maneuver, intersections }) => {
    const intersection = intersections[0];
    return overpassJunction(maneuver.location, {
      bearings: intersection.bearings, incoming: intersection.in, outgoing: intersection.out,
    }, ways);
  });
  assert.deepEqual(results.map(Boolean), [true, true, true, true, true]);
  assert.deepEqual(results.map((result) => result && [
    result.bearings[result.incoming], result.bearings[result.outgoing],
  ]), [[137, 310], [125, 306], [167, 336], [68, 246], [212, 32]]);
});

test('enriches all reported Coo to Spa maneuvers', async () => {
  const { ways, steps } = JSON.parse(readFileSync(new URL('../src/fixtures/coo-spa-junctions.json', import.meta.url), 'utf8')) as {
    ways: { id: number; nodes: number[]; geometry: [number, number][]; tags: Record<string, unknown> }[];
    steps: { maneuver: { location: [number, number] } }[];
  };
  const start = steps[0].maneuver.location;
  const end = steps.at(-1)!.maneuver.location;
  const instructions = generateInstructions([{ steps: [
    { distance: 0, maneuver: { type: 'depart', location: start, bearing_after: 0 } },
    ...steps,
    { distance: 0, maneuver: { type: 'arrive', location: end, bearing_before: 0 } },
  ] }], 2);
  assert.ok(instructions);
  const fetchOriginal = globalThis.fetch;
  const elements = ways.map((way) => ({
    ...way, type: 'way', geometry: way.geometry.map(([lon, lat]) => ({ lon, lat })),
  }));
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ elements }));
    await enrichRoadGeometry(instructions, 'http://localhost/overpass');
  } finally {
    globalThis.fetch = fetchOriginal;
  }
  const junctions = instructions.slice(1, -1);
  assert.deepEqual(junctions.map((instruction) => instruction.tulip !== null), [true, true, true, true, true]);
  // Place du Marais matches directly, so it needs no expanded-matching warning.
  assert.deepEqual(junctions.map((instruction) =>
    instruction.diagramReason?.includes('Expanded road matching is experimental') ?? false),
  [true, true, true, true, false]);
});

test('keeps dense shape nodes but rejects disconnected or competing nearby junctions', () => {
  const roads = [
    { nodes: [1, 2, 3, 4], geometry: [origin, point(0, 1), point(0, 3), point(0, 30)] },
    { nodes: [1, 5], geometry: [origin, point(30, 0)] },
    { nodes: [1, 6], geometry: [origin, point(0, -30)] },
  ];
  assert.ok(overpassJunction(origin, tulip, roads));
  assert.equal(overpassJunction(origin, tulip, [...roads,
    { nodes: [10, 11], geometry: [point(2, 1), point(30, 1)] }]), null);
  assert.equal(overpassJunction(origin, tulip, [...roads,
    { nodes: [3, 12], geometry: [point(0, 3), point(-30, 3)] }]), null);
});

test('ignores private driveways when matching a junction', () => {
  const roads = [
    { nodes: [1, 2], geometry: [origin, point(0, 30)] },
    { nodes: [1, 3], geometry: [origin, point(30, 0)] },
    { nodes: [1, 4], geometry: [origin, point(0, -30)] },
  ];
  const driveway = (access: string) => ({ nodes: [10, 11], geometry: [point(2, 1), point(30, 1)],
    tags: { highway: 'service', service: 'driveway', access } });
  assert.equal(overpassJunction(origin, tulip, [...roads, driveway('private')])?.bearings.length, 3);
  assert.equal(overpassJunction(origin, tulip, [...roads, driveway('yes')]), null);
});

test('rejects extended bearing matches when two curved arms could match', () => {
  const roads = [
    { nodes: [1, 2, 3], geometry: [origin, point(-4, 4), point(0, 24)] },
    { nodes: [1, 4, 5], geometry: [origin, point(4, 4), point(0, 24)] },
    { nodes: [1, 6], geometry: [origin, point(0, -30)] },
  ];
  assert.equal(overpassJunction(origin, { bearings: [0, 180], incoming: 1, outgoing: 0 }, roads), null);
});

test('follows the supplied Sterrenlaan and Fakkellaan turns through connected car-road junctions', () => {
  // The supplied GeoJSON has no node IDs, so these fixtures infer connections at shared coordinates.
  type Point = [number, number];
  const examples: { roads: Point[][]; route: Point[]; incoming: Point }[] = [
    {
      roads: [
        [[5.4872459, 51.466377], [5.4873166, 51.4665516], [5.4876154, 51.467337], [5.4876454, 51.4674159], [5.4876725, 51.4674873], [5.4876758, 51.4675839]],
        [[5.487469, 51.4675899], [5.4876758, 51.4675839], [5.4878856, 51.4675779], [5.4885306, 51.4675643]],
        [[5.4876758, 51.4675839], [5.4876805, 51.4677258]],
        [[5.489257, 51.4676539], [5.4880052, 51.4677174], [5.4878942, 51.4677203], [5.4876805, 51.4677258], [5.4874882, 51.4677308], [5.4865421, 51.467755]],
        [[5.4876805, 51.4677258], [5.4876822, 51.4677766], [5.4876475, 51.4681029]],
      ],
      route: [[5.4876758, 51.4675839], [5.4876805, 51.4677258], [5.4874882, 51.4677308], [5.4865421, 51.467755]],
      incoming: [5.4876725, 51.4674873],
    },
    {
      roads: [
        [[5.4610122, 51.47429], [5.4604997, 51.4748011], [5.4604342, 51.4748663], [5.4603561, 51.4749588], [5.4603125, 51.4750078]],
        [[5.460031, 51.474823], [5.4603561, 51.4749588], [5.4605406, 51.4750375], [5.4606234, 51.4750776], [5.461049, 51.4752845]],
        [[5.461049, 51.4752845], [5.4605738, 51.4751247], [5.4604876, 51.4750899], [5.4603125, 51.4750078], [5.4599822, 51.4748861], [5.4597947, 51.4748148], [5.459714, 51.4747773], [5.4594891, 51.4746323]],
        [[5.4603125, 51.4750078], [5.4602145, 51.4751251], [5.4597425, 51.4756155]],
        [[5.4592921, 51.4755843], [5.4598347, 51.4750364], [5.4598855, 51.47499], [5.4599822, 51.4748861], [5.460031, 51.474823]],
      ],
      route: [[5.4603561, 51.4749588], [5.4603125, 51.4750078], [5.4599822, 51.4748861], [5.4597947, 51.4748148], [5.459714, 51.4747773], [5.4594891, 51.4746323]],
      incoming: [5.4604342, 51.4748663],
    },
  ];
  for (const { roads, route, incoming } of examples) {
    const ids = new Map<string, number>();
    const node = (position: Point) => {
      const key = position.join(',');
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      return ids.get(key)!;
    };
    const ways = roads.map((geometry) => ({
      nodes: geometry.map(node), geometry, tags: { highway: 'secondary' },
    }));
    const start = route[0];
    const bearing = (position: Point) => {
      const east = (position[0] - start[0]) * Math.cos(start[1] * Math.PI / 180);
      const north = position[1] - start[1];
      return Math.round((Math.atan2(east, north) * 180 / Math.PI + 360) % 360) % 360;
    };
    const origin: Point = [Number(start[0].toFixed(6)), Number(start[1].toFixed(6))];
    const mapped = overpassJunction(origin, {
      bearings: [bearing(incoming), bearing(route[1])], incoming: 0, outgoing: 1,
    }, ways);
    assert.ok(mapped);
    const rounded = route.map(([lon, lat]): Point => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
    const diagram = complexJunction(origin, mapped, 'left', rounded, ways);
    assert.ok(diagram, `could not build connected junction at ${origin}`);
    assert.equal(diagram.kind, 'complex-junction');
    assert.ok(diagram.roads.length >= 7);
    const selected = diagram.route;
    const before = selected[1].map((value, index) => value - selected[0][index]);
    const after = selected.at(-1)!.map((value, index) => value - selected.at(-2)![index]);
    assert.ok(before[0] * after[1] - before[1] * after[0] > 0, 'selected route turns left');
    const nonCar = ['cycleway', 'footway', 'path', 'busway'].map((highway, index) => ({
      nodes: [node(route[1]), 1000 + index],
      geometry: [route[1], [route[1][0] + 0.0001, route[1][1] + index * 0.0001] as Point],
      tags: { highway },
    }));
    assert.deepEqual(complexJunction(origin, mapped, 'left', rounded, [...ways, ...nonCar]), diagram);
    assert.equal(complexJunction(origin, mapped, 'left', rounded.slice(0, 2), ways), null);
    const wrongRoute: Point[] = [rounded[0], [rounded[1][0] + 0.001, rounded[1][1]], ...rounded.slice(2)];
    assert.equal(complexJunction(origin, mapped, 'left', wrongRoute, ways), null);
  }
});

test('matches left and right connected turns without guessing ambiguous route nodes', () => {
  for (const sign of [-1, 1]) {
    const roads = [
      { nodes: [1, 2], geometry: [origin, point(0, -30)] },
      { nodes: [1, 3], geometry: [origin, point(30, 0)] },
      { nodes: [1, 4], geometry: [origin, point(-30, 0)] },
      { nodes: [1, 5], geometry: [origin, point(0, 10)] },
      { nodes: [5, 6], geometry: [point(0, 10), point(0, 40)] },
      { nodes: [5, 7, 8], geometry: [point(0, 10), point(sign * 30, 10), point(sign * 60, 10)] },
    ];
    const mapped = overpassJunction(origin, { bearings: [180, 0], incoming: 0, outgoing: 1 }, roads);
    assert.ok(mapped);
    const route = [origin, point(0, 10), point(sign * 30, 10), point(sign * 60, 10)];
    const direction = sign < 0 ? 'left' : 'right';
    const diagram = complexJunction(origin, mapped, direction, route, roads);
    assert.ok(diagram, direction);
    const connectors = diagram.roads.filter((road) => road.length === 2 &&
      Math.abs(road[0][0]) < 0.01 && Math.abs(road[1][0]) < 0.01 &&
      Math.abs(Math.abs(road[1][1] - road[0][1]) - 10) < 0.01);
    assert.equal(connectors.length, 1, 'draw the connector once without shortening it');
    const stubs = diagram.roads.filter((road) => road !== connectors[0]);
    assert.ok(stubs.every((road) =>
      road.slice(1).reduce((sum, point, index) =>
        sum + Math.hypot(point[0] - road[index][0], point[1] - road[index][1]), 0) <= 12.01));
    assert.ok(stubs.some((road) => road.slice(1).reduce((sum, point, index) =>
      sum + Math.hypot(point[0] - road[index][0], point[1] - road[index][1]), 0) >= 11.99));
    assert.equal(complexJunction(origin, mapped, sign < 0 ? 'right' : 'left', route, roads), null);
    const ambiguous = { nodes: [5, 9], geometry: [point(0, 10), point(sign * 30, 10.5)] };
    assert.equal(complexJunction(origin, mapped, direction, route, [...roads, ambiguous]), null);
  }
});

test('shortens Vlijmenseweg road stubs without breaking mapped junction connections', () => {
  const { ways } = JSON.parse(readFileSync(new URL('../src/fixtures/vlijmenseweg-junction.json', import.meta.url), 'utf8')) as {
    ways: { id: number; nodes: number[]; geometry: [number, number][]; tags: Record<string, unknown> }[];
  };
  const start: [number, number] = [5.260667, 51.692197];
  const route: [number, number][] = [start, [5.260621, 51.692072], [5.260847, 51.692035],
    [5.261008, 51.692004], [5.261373, 51.691941]];
  const mapped = overpassJunction(start, { bearings: [15, 193], incoming: 0, outgoing: 1 }, ways);
  assert.ok(mapped);
  const diagram = complexJunction(start, mapped, 'left', route, ways);
  assert.ok(diagram);
  const junction = ways.flatMap((way) => way.nodes.map((id, index) => ({ id, point: way.geometry[index] })))
    .find(({ point }) => Math.abs(point[0] - 5.2609) < 0.00005 && Math.abs(point[1] - 51.69216) < 0.00005);
  assert.ok(junction);
  const target: [number, number] = [
    (junction.point[0] - start[0]) * 111320 * Math.cos(start[1] * Math.PI / 180),
    (junction.point[1] - start[1]) * 111320,
  ];
  assert.equal(diagram.roads.filter((road) => Math.hypot(
    road.at(-1)![0] - target[0], road.at(-1)![1] - target[1]) < 0.5).length, 2);
  const unique = new Set(diagram.roads.map((road) => {
    const forward = JSON.stringify(road), reverse = JSON.stringify([...road].reverse());
    return forward < reverse ? forward : reverse;
  }));
  assert.equal(unique.size, diagram.roads.length);
  assert.ok(diagram.route.at(-1)![0] > 20);
  const branch = diagram.route[diagram.route.length - 3];
  const tips = diagram.roads.filter((road) =>
    Math.hypot(road[0][0] - branch[0], road[0][1] - branch[1]) < 0.01 &&
    road.slice(1).reduce((sum, point, index) =>
      sum + Math.hypot(point[0] - road[index][0], point[1] - road[index][1]), 0) <= 12.01);
  assert.ok(tips.length > 0, 'shorten the outward tip at the selected exit');
});

test('draws a longer connector once instead of overlapping two shortened arms', () => {
  const ways = [
    { nodes: [1, 2], geometry: [origin, point(0, -30)] },
    { nodes: [1, 3], geometry: [origin, point(30, 0)] },
    { nodes: [1, 4], geometry: [origin, point(-30, 0)] },
    { nodes: [1, 5], geometry: [origin, point(0, 20)] },
    { nodes: [5, 6], geometry: [point(0, 20), point(0, 50)] },
    { nodes: [5, 7, 8], geometry: [point(0, 20), point(-30, 20), point(-60, 20)] },
  ];
  const mapped = overpassJunction(origin, { bearings: [180, 0], incoming: 0, outgoing: 1 }, ways);
  assert.ok(mapped);
  const diagram = complexJunction(origin, mapped, 'left',
    [origin, point(0, 20), point(-30, 20), point(-60, 20)], ways);
  assert.ok(diagram);
  const connector = diagram.roads.filter((road) => road.length === 2 &&
    Math.abs(road[0][0]) < 0.01 && Math.abs(road[1][0]) < 0.01 &&
    Math.abs(Math.abs(road[1][1] - road[0][1]) - 20) < 0.01);
  assert.equal(connector.length, 1);
});

test('groups carriageways for the four supplied roundabouts using their actual OSM nodes', () => {
  const { ways } = JSON.parse(readFileSync(new URL('../src/fixtures/structuurweg-roundabouts.json', import.meta.url), 'utf8')) as {
    ways: { id: number; nodes: number[]; geometry: [number, number][]; tags: Record<string, unknown> }[];
  };
  const cases: { entry: [number, number]; exit: [number, number]; before: number; after: number;
    next: [number, number]; roads: number; groups: number[][] }[] = [
    { entry: [5.378585, 51.639046], exit: [5.378951, 51.639135], before: 42, after: 91,
      next: [5.378687, 51.639037], roads: 4, groups: [] },
    { entry: [5.411915, 51.632936], exit: [5.412545, 51.633007], before: 127, after: 39,
      next: [5.411918, 51.632904], roads: 4, groups: [] },
    { entry: [5.431688, 51.628639], exit: [5.432018, 51.628401], before: 136, after: 116,
      next: [5.431667, 51.628619], roads: 3, groups: [[0, 1, 7], [4, 5, 6]] },
    { entry: [5.439297, 51.624726], exit: [5.439666, 51.624561], before: 120, after: 95,
      next: [5.439294, 51.624663], roads: 4, groups: [[3, 4, 5]] },
  ];
  for (const { entry, exit, before, after, next, roads, groups } of cases) {
    const near = (geometry: [number, number][], location: [number, number]) =>
      geometry.slice(1).some((point, index) => {
        const offset = (coordinate: [number, number]) => [
          (coordinate[0] - location[0]) * 111320 * Math.cos(location[1] * Math.PI / 180),
          (coordinate[1] - location[1]) * 111320,
        ];
        const a = offset(geometry[index]), b = offset(point);
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(a[0] + t * dx, a[1] + t * dy) <= 50;
      });
    const selected = ways.filter((way) => near(way.geometry, entry) || near(way.geometry, exit));
    const topology = roundaboutTopology(entry, exit, before, after, selected, [entry, next]);
    assert.ok(topology, `${entry}`);
    const grouped = [...(topology.pairedArms ?? []), ...(topology.groupedArms ?? [])];
    assert.equal(topology.arms.length - grouped.reduce((sum, group) => sum + group.length - 1, 0), roads);
    assert.deepEqual(topology.groupedArms ?? [], groups);
    assert.ok(grouped.every((group) => !(group.includes(topology.entryArm) && group.includes(topology.exitArm))));
  }
  const changed = ways.map((way) => way.id === 684420407
    ? { ...way, tags: { ...way.tags, name: 'Different road' } } : way);
  const separate = roundaboutTopology(cases[2].entry, cases[2].exit, cases[2].before,
    cases[2].after, changed, [cases[2].entry, cases[2].next]);
  assert.ok(separate);
  assert.ok(!(separate.groupedArms ?? []).some((group) => group.includes(0) && group.includes(1)));
});

test('excludes walking and cycling paths from junction arms and road tracing', () => {
  const roads = [
    { nodes: [1, 2, 3], geometry: [origin, point(0, 10), point(0, 30)], tags: { highway: 'residential' } },
    { nodes: [1, 4], geometry: [origin, point(0, -30)], tags: { highway: 'service', access: 'private' } },
    { nodes: [1, 5], geometry: [origin, point(30, 0)], tags: { highway: 'residential' } },
  ];
  const paths = ['cycleway', 'footway', 'path', 'steps', 'pedestrian', 'bridleway'].map((highway, index) => ({
    nodes: [1, 10 + index], geometry: [origin, point(-20, index + 10)], tags: { highway },
  }));
  paths.push({ nodes: [2, 30], geometry: [point(0, 10), point(20, 10)], tags: { highway: 'cycleway' } });
  const result = overpassJunction(origin, { bearings: [0, 90, 180], incoming: 2, outgoing: 1 }, [...roads, ...paths]);
  assert.ok(result);
  assert.deepEqual(result.bearings, [0, 180, 90]);
  assert.ok(Math.abs(result.arms![0]!.points.at(-1)![1] - 24) < 0.01);
  assert.equal(overpassJunction(origin, { bearings: [0, 180, 270], incoming: 1, outgoing: 2 }, [...roads, ...paths]), null);
});

test('matches left and right routes through Y, T, four-, five- and six-road junctions', () => {
  for (const bearings of [[30, 180, 330], [90, 180, 270], [0, 90, 180, 270],
    [0, 60, 120, 180, 270], [0, 50, 100, 180, 230, 280]]) {
    const ways = bearings.map((angle, index) => {
      const radians = angle * Math.PI / 180;
      return { nodes: [1, index + 10], geometry: [origin, point(30 * Math.sin(radians), 30 * Math.cos(radians))] };
    });
    const incoming = bearings.indexOf(180);
    for (const outgoing of [bearings.findIndex((angle) => angle > 0 && angle < 180),
      bearings.findIndex((angle) => angle > 180)]) {
      const result = overpassJunction(origin, { bearings, incoming, outgoing }, ways);
      assert.ok(result, `bearings ${bearings}, outgoing ${outgoing}`);
      assert.equal(result.arms?.length, bearings.length);
      assert.equal(result.bearings[result.incoming], 180);
      assert.equal(result.bearings[result.outgoing], bearings[outgoing]);
    }
  }
});

test('uses short mapped road arms without inventing their continuation', () => {
  const ways = [
    { nodes: [1, 2], geometry: [origin, point(0, 30)] },
    { nodes: [1, 3], geometry: [origin, point(30, 0)] },
    { nodes: [1, 4], geometry: [origin, point(0, -6)] },
    { nodes: [4, 5], geometry: [point(0, -6), point(-20, -20)] },
    { nodes: [4, 6], geometry: [point(0, -6), point(20, -20)] },
  ];
  const result = overpassJunction(origin, { bearings: [0, 90, 180], incoming: 2, outgoing: 1 }, ways);
  assert.ok(result);
  const last = result.arms?.[result.incoming]?.points.at(-1);
  assert.ok(last);
  assert.ok(Math.abs(last[1] + 6) < 0.01);
  const tooShort = ways.map((way) => way.nodes[0] === 1 && way.nodes[1] === 4
    ? { ...way, geometry: [origin, point(0, -2)] } : way).slice(0, 3);
  assert.equal(overpassJunction(origin, { bearings: [0, 90, 180], incoming: 2, outgoing: 1 }, tooShort), null);
});

test('matches close roads only when their nearest bearings are distinct and unambiguous', () => {
  const bearings = [0, 30, 180];
  const ways = bearings.map((angle, index) => ({
    nodes: [1, index + 2],
    geometry: [origin, point(30 * Math.sin(angle * Math.PI / 180), 30 * Math.cos(angle * Math.PI / 180))],
  }));
  assert.ok(overpassJunction(origin, { bearings: [12, 30, 180], incoming: 2, outgoing: 1 }, ways));
  assert.equal(overpassJunction(origin, { bearings: [15, 30, 180], incoming: 2, outgoing: 1 }, ways), null);
});

test('samples road arms relative to a nearby mapped junction instead of the OSRM coordinate', () => {
  const junction = point(3, 0);
  const ways = [
    { nodes: [1, 2], geometry: [junction, point(3, 30)] },
    { nodes: [1, 3], geometry: [junction, point(33, 0)] },
    { nodes: [1, 4], geometry: [junction, point(3, -30)] },
  ];
  const result = overpassJunction(origin, { bearings: [0, 90, 180], incoming: 2, outgoing: 1 }, ways);
  assert.ok(result);
  const firstNorth = result.arms?.[0]?.points[0];
  assert.ok(firstNorth);
  assert.ok(Math.abs(firstNorth[0]) < 0.01);
  assert.ok(Math.abs(firstNorth[1] - 4) < 0.01);
});

test('follows an untaken road across split ways and nearby shape nodes', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8, 9], geometry: [origin, point(2, 0), point(10, 0)] },
    { nodes: [9, 10, 11], geometry: [point(10, 0), point(20, 2), point(30, 5)] },
  ];
  const arms = matchOsmArms(origin, tulip, ways);
  assert.deepEqual(arms.map((arm) => arm?.source), ['openstreetmap', 'openstreetmap', 'openstreetmap']);
  assert.equal(arms[1]?.points.length, 6);
  assert.ok((arms[1]?.points[5][1] ?? 0) > 2);
});

test('does not guess at another junction or continue through a branch', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8], geometry: [origin, point(10, 0)] },
    { nodes: [8, 9], geometry: [point(10, 0), point(30, 5)] },
    { nodes: [8, 10], geometry: [point(10, 0), point(30, -5)] },
  ];
  const arms = matchOsmArms(origin, tulip, ways);
  assert.ok(arms[0]);
  assert.equal(arms[1], null);
  assert.ok(arms[2]);
  const nearbyJunction = [
    { nodes: [20, 21], geometry: [point(2, 2), point(4, 20)] },
    { nodes: [20, 22], geometry: [point(2, 2), point(20, 4)] },
    { nodes: [20, 23], geometry: [point(2, 2), point(-20, 4)] },
  ];
  assert.ok(matchOsmArms(origin, tulip, [...ways, ...nearbyJunction]).every((arm) => arm === null));
});

test('builds a roundabout ring with skipped exits and matches selected entry and exit', () => {
  const center: [number, number] = [5, 52];
  const ringPoints = Array.from({ length: 8 }, (_, index) => {
    const angle = index * Math.PI / 4;
    return [
      center[0] + Math.sin(angle) * 15 / (111320 * Math.cos(center[1] * Math.PI / 180)),
      center[1] + Math.cos(angle) * 15 / 111320,
    ] as [number, number];
  });
  const ringNodes = ringPoints.map((_, index) => 100 + index);
  const entryBearing = (Math.atan2(
    (ringPoints[1][0] - ringPoints[0][0]) * Math.cos(center[1] * Math.PI / 180),
    ringPoints[1][1] - ringPoints[0][1],
  ) * 180 / Math.PI + 360) % 360;
  const ways: {
    id: number;
    nodes: number[];
    geometry: [number, number][];
    tags?: Record<string, unknown>;
  }[] = [{
    id: 1, nodes: [...ringNodes, ringNodes[0]], geometry: [...ringPoints, ringPoints[0]],
    tags: { junction: 'roundabout', highway: 'residential' },
  }];
  const addExit = (index: number, outwardBearing: number) => {
    const origin = ringPoints[index];
    const coords = [origin];
    for (const metres of [10, 20, 30]) {
      const angle = outwardBearing * Math.PI / 180;
      coords.push([
        origin[0] + Math.sin(angle) * metres / (111320 * Math.cos(origin[1] * Math.PI / 180)),
        origin[1] + Math.cos(angle) * metres / 111320,
      ]);
    }
    ways.push({ id: 10 + index, nodes: [ringNodes[index], 200 + index], geometry: [origin, coords[1]], tags: { highway: 'residential' } });
    ways.push({ id: 20 + index, nodes: [200 + index, 300 + index, 400 + index], geometry: coords.slice(1) });
  };
  addExit(0, (entryBearing + 180) % 360);
  addExit(2, 45);
  addExit(3, 135);
  addExit(5, 270);
  const shortOrigin = ringPoints[6];
  const shortBearing = 200;
  const shortEnd: [number, number] = [
    shortOrigin[0] + Math.sin(shortBearing * Math.PI / 180) * 12 /
      (111320 * Math.cos(center[1] * Math.PI / 180)),
    shortOrigin[1] + Math.cos(shortBearing * Math.PI / 180) * 12 / 111320,
  ];
  ways.push({ id: 16, nodes: [ringNodes[6], 506], geometry: [shortOrigin, shortEnd], tags: { highway: 'residential' } });
  const exitBearing = 135;
  const topology = roundaboutTopology(ringPoints[0], ringPoints[3], entryBearing, exitBearing, ways,
    ringPoints.slice(0, 4));
  assert.ok(topology);
  assert.equal(topology.ring.length, 8);
  assert.equal(topology.arms.length, 5);
  assert.deepEqual(topology.diagramWarnings, []);
  assert.equal(topology.arms[topology.entryArm].ringIndex, 0);
  assert.equal(topology.arms[topology.exitArm].ringIndex, 3);
  assert.ok(topology.arms.some((arm) => arm.ringIndex === 2));
  assert.ok(topology.arms.some((arm) => arm.ringIndex === 5));
  const shortArm = topology.arms.find((arm) => arm.ringIndex === 6);
  assert.ok(shortArm);
  assert.ok(Math.abs(Math.hypot(shortArm.points[5][0] - shortArm.points[0][0],
    shortArm.points[5][1] - shortArm.points[0][1]) - 10) < 0.01);
  assert.ok(topology.arms.every((arm) => arm.points.length === 6));
  const nonRoadWays = ['cycleway', 'footway', 'path', 'steps', 'pedestrian', 'bridleway'].map((highway, index) => ({
    id: 700 + index, nodes: [ringNodes[index], 800 + index],
    geometry: [ringPoints[index], point(-40 - index, 40)], tags: { highway },
  }));
  const withoutPaths = roundaboutTopology(ringPoints[0], ringPoints[3], entryBearing, exitBearing,
    [...ways, ...nonRoadWays], ringPoints.slice(0, 4));
  assert.deepEqual(withoutPaths, topology);
  const undrawable = roundaboutTopology(ringPoints[0], ringPoints[3], entryBearing, exitBearing,
    [...ways, { id: 900, nodes: [ringNodes[1], 901],
      geometry: [ringPoints[1], ringPoints[1]], tags: { highway: 'service' } }], ringPoints.slice(0, 4));
  assert.ok(undrawable);
  assert.match(undrawable.diagramWarnings.join(' '), /1 mapped road arm\(s\) could not be drawn/);
  const pathOnlyExit = ways.map((way) => way.id === 13
    ? { ...way, tags: { highway: 'cycleway' } } : way);
  assert.equal(roundaboutTopology(ringPoints[0], ringPoints[3], entryBearing, exitBearing,
    pathOnlyExit, ringPoints.slice(0, 4)), null);
  ways[0].tags = { junction: 'circular', highway: 'residential' };
  assert.ok(roundaboutTopology(ringPoints[0], ringPoints[3], entryBearing, exitBearing, ways, ringPoints.slice(0, 4)));
  ways[0].nodes.splice(1, 0, 999);
  ways[0].geometry.splice(1, 0, [
    ringPoints[0][0] + (ringPoints[1][0] - ringPoints[0][0]) * 0.02,
    ringPoints[0][1] + (ringPoints[1][1] - ringPoints[0][1]) * 0.02,
  ]);
  assert.ok(roundaboutTopology(ringPoints[0], ringPoints[3], entryBearing, exitBearing, ways, ringPoints.slice(0, 4)));
  addExit(1, 0);
  const ambiguousEntry: [number, number] = [
    (ringPoints[0][0] + ringPoints[1][0]) / 2,
    (ringPoints[0][1] + ringPoints[1][1]) / 2,
  ];
  assert.equal(roundaboutTopology(ambiguousEntry, ringPoints[3], entryBearing, exitBearing, ways, ringPoints.slice(0, 4)), null);
});

test('identifies only unambiguous opposite one-way carriageways as a single road', () => {
  const ring = Array.from({ length: 8 }, (_, index) => {
    const angle = index * Math.PI / 4;
    return point(Math.sin(angle) * 10, Math.cos(angle) * 10);
  });
  const shift = (origin: [number, number], north: number): [number, number] =>
    [origin[0], origin[1] + north / 111320];
  const ways = [
    { id: 1, nodes: [100, 101, 102, 103, 104, 105, 106, 107, 100],
      geometry: [...ring, ring[0]], tags: { junction: 'roundabout' } },
    { id: 2, nodes: [100, 201], geometry: [ring[0], shift(ring[0], 24)],
      tags: { oneway: '-1', name: 'Main Road' } },
    { id: 3, nodes: [101, 202], geometry: [ring[1], shift(ring[1], 24)],
      tags: { oneway: 'yes', name: 'Main Road' } },
    { id: 4, nodes: [104, 203], geometry: [ring[4], shift(ring[4], -24)],
      tags: { oneway: 'yes', name: 'Other Road' } },
  ];
  const get = () => roundaboutTopology(ring[0], ring[4], 180, 180, ways, ring.slice(0, 5));
  const topology = get();
  assert.ok(topology);
  assert.equal(topology.pairedArms?.length, 1);
  assert.ok(topology.pairedArms[0].includes(topology.entryArm));
  assert.ok(!topology.pairedArms[0].includes(topology.exitArm));
  assert.deepEqual(topology.diagramWarnings, []);
  ways[2].tags.name = 'Different Road';
  assert.equal(get()?.pairedArms, undefined);
  ways[2].tags.name = 'Main Road';
  ways[2].tags.oneway = '-1';
  assert.equal(get()?.pairedArms, undefined);
  ways[2].tags.oneway = 'yes';
  ways.push({ id: 5, nodes: [107, 204], geometry: [ring[7], shift(ring[7], 24)],
    tags: { oneway: 'yes', name: 'Main Road' } });
  assert.equal(get()?.pairedArms, undefined);
});

test('pairs named one-way arms that rejoin beyond the short geometry sample', () => {
  // Rotonde Oosteind: coordinates and tags from OpenStreetMap contributors (ODbL).
  const ring: [number, number][] = [
    [5.3394102, 51.5931769], [5.339577, 51.5932013],
    [5.3396434, 51.5932909], [5.3396219, 51.5933447],
    [5.3394906, 51.5934053], [5.3393489, 51.593387],
    [5.33927, 51.5933115], [5.3392873, 51.5932376],
  ];
  let nodeId = 100;
  const nodes = new Map<string, number>();
  const node = (p: [number, number]) => {
    const key = p.join(',');
    if (!nodes.has(key)) nodes.set(key, nodeId++);
    return nodes.get(key)!;
  };
  const way = (id: number, geometry: [number, number][], tags: Record<string, unknown>) =>
    ({ id, nodes: geometry.map(node), geometry, tags });
  const eastIn: [number, number][] = [[5.3399993, 51.5932322], [5.3398632, 51.5932292],
    [5.3397658, 51.5932442], [5.3396948, 51.5932642], ring[2]];
  const eastOut: [number, number][] = [ring[1], [5.3396431, 51.5931959],
    [5.3397196, 51.5931851], [5.3398295, 51.5931789], [5.3398953, 51.5931945], eastIn[0]];
  const westIn: [number, number][] = [[5.3390101, 51.5933926], [5.3390686, 51.5933826],
    [5.3391087, 51.5933742], [5.3391519, 51.5933624], [5.339216, 51.5933375], ring[6]];
  const westOut: [number, number][] = [ring[5], [5.3392649, 51.5933938],
    [5.3391859, 51.5934012], [5.3390647, 51.5933969], westIn[0]];
  const approach: [number, number][] = [[5.3392871, 51.5931147], [5.3393508, 51.5931534], ring[0]];
  const oneway = (name: string) => ({ highway: 'tertiary', name, oneway: 'yes' });
  const ways = [
    way(1, [...ring, ring[0]], { highway: 'secondary', junction: 'roundabout' }),
    way(2, eastIn, oneway('Schijndelseweg')), way(3, eastOut, oneway('Schijndelseweg')),
    way(4, westIn, oneway('Het Klaverblad')), way(5, westOut, oneway('Het Klaverblad')),
    way(6, approach, { highway: 'secondary', name: 'Schijndelseweg' }),
  ];
  const heading = (a: [number, number], b: [number, number]) =>
    (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
  const get = () => roundaboutTopology(ring[0], ring[1], heading(approach[1], approach[2]),
    heading(eastOut[0], eastOut[1]), ways, [ring[0], ring[1]]);
  const topology = get();
  assert.ok(topology);
  assert.equal(topology.arms.length, 5);
  assert.equal(topology.pairedArms?.length, 2);
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.exitArm)));
  assert.ok(!topology.pairedArms.some((pair) => pair.includes(topology.entryArm)));
  ways[2].tags.name = 'Different road';
  assert.equal(get()?.pairedArms?.length, 1);
  ways[2].tags.name = 'Schijndelseweg';
  ways[2].tags.oneway = '-1';
  assert.equal(get()?.pairedArms?.length, 1);
  ways[2].tags.oneway = 'yes';
  ways.push(way(7, [ring[3], [5.3398, 51.59330], eastIn[0]], oneway('Schijndelseweg')));
  const ambiguous = get();
  assert.ok(ambiguous);
  assert.ok(!ambiguous.pairedArms?.some((pair) => pair.includes(ambiguous.exitArm)));
});

test('groups the four Oosteind roads despite crossings with cycle paths', () => {
  const data = JSON.parse(readFileSync(new URL('../src/fixtures/oosteind.json', import.meta.url), 'utf8')) as {
    features: { id: string; tags: Record<string, unknown>; coordinates: [number, number][] }[];
  };
  const nodes = new Map<string, number>();
  const node = (point: [number, number]) => {
    const key = point.join(',');
    if (!nodes.has(key)) nodes.set(key, nodes.size + 1);
    return nodes.get(key)!;
  };
  const ways = data.features.map((feature) => ({
    id: Number(feature.id.split('/')[1]), tags: feature.tags,
    geometry: feature.coordinates, nodes: feature.coordinates.map(node),
  }));
  const route = ways.find((way) => way.id === 7174636)!.geometry;
  const topology = roundaboutTopology([5.33941, 51.593177], [5.339577, 51.593201], 56, 97, ways, route);
  assert.ok(topology);
  assert.equal(topology.arms.length, 8);
  assert.equal(topology.pairedArms?.length, 4);
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.entryArm)));
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.exitArm)));
  const heading = (a: [number, number], b: [number, number]) =>
    (Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
  const fromNorth: [number, number] = [5.3394906, 51.5934053];
  const routeFromNorth: [number, number][] = [fromNorth, [5.3394413, 51.5934071],
    [5.33927, 51.5933115], [5.3392873, 51.5932376], [5.3394102, 51.5931769], [5.339577, 51.5932013]];
  const alternate = roundaboutTopology(fromNorth, [5.339577, 51.5932013],
    heading([5.3395486, 51.5934359], fromNorth), 97, ways, routeFromNorth);
  assert.ok(alternate);
  assert.equal(alternate.pairedArms?.length, 4);
  const approach = ways.find((way) => way.id === 401857445)!;
  approach.tags.oneway = undefined;
  const uncertain = roundaboutTopology([5.33941, 51.593177], [5.339577, 51.593201], 56, 97, ways, route);
  assert.ok(uncertain);
  assert.equal(uncertain.pairedArms?.length, 3);
  assert.ok(!uncertain.pairedArms?.some((pair) => pair.includes(uncertain.entryArm)));
});

test('matches De Goor carriageways with sparse long segments and keeps the selected exit', () => {
  const data = JSON.parse(readFileSync(new URL('../src/fixtures/de-goor.json', import.meta.url), 'utf8')) as {
    features: { id: string; tags: Record<string, unknown>; coordinates: [number, number][] }[];
  };
  const nodes = new Map<string, number>();
  const node = (point: [number, number]) => {
    const key = point.join(',');
    if (!nodes.has(key)) nodes.set(key, nodes.size + 1);
    return nodes.get(key)!;
  };
  const ways = data.features.map((feature) => ({
    id: Number(feature.id.split('/')[1]), tags: feature.tags,
    geometry: feature.coordinates, nodes: feature.coordinates.map(node),
  }));
  const route = ways.find((way) => way.id === 406244206)!.geometry;
  const get = () => roundaboutTopology([5.340187, 51.575918], [5.340467, 51.575739], 149, 146, ways, route);
  const topology = get();
  assert.ok(topology);
  assert.equal(topology.arms.length, 7);
  assert.equal(topology.pairedArms?.length, 3);
  assert.equal(topology.arms.length - topology.pairedArms.length, 4);
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.entryArm)));
  assert.ok(!topology.pairedArms.some((pair) => pair.includes(topology.exitArm)));
  ways.find((way) => way.id === 7174893)!.tags.name = 'Different road';
  assert.equal(get()?.pairedArms?.length, 2);
});

test('does not use OSRM step shapes for selected arms', () => {
  const result = generateInstructions([{ steps: [
    { distance: 30, maneuver: { type: 'depart', location: south.at(-1), bearing_after: 0 },
      geometry: { type: 'LineString', coordinates: [...south].reverse() } },
    { distance: 30, maneuver: { type: 'turn', modifier: 'straight', location: origin },
      intersections: [{ location: origin, bearings: [0, 90, 180], entry: [true, true, false], in: 2, out: 0 }],
      geometry: { type: 'LineString', coordinates: north } },
    { distance: 0, maneuver: { type: 'arrive', location: north.at(-1), bearing_before: 0 } },
  ] }], 2);
  const junction = result?.[1].tulip;
  assert.ok(junction && !('kind' in junction));
  assert.equal(junction.arms, undefined);
});
