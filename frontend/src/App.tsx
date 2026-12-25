import { useRef, useState } from 'react';
import type { FormEvent, PointerEvent } from 'react';
import { divIcon } from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, useMapEvents } from 'react-leaflet';
import { isTulip, TulipDiagram } from './TulipDiagram';
import type { Tulip } from './TulipDiagram';
import type { RoundaboutSource, RoundaboutTulip } from './TulipDiagram';

type Waypoint = {
  id: number;
  latitude: number;
  longitude: number;
};

type Route = {
  geometry: { type: 'LineString'; coordinates: [number, number][] };
  distance: number;
  duration: number;
  instructions: Instruction[];
};

type Instruction = {
  text: string;
  type: string;
  location: [number, number];
  distanceFromStart: number;
  distanceToNext: number;
  warning: boolean;
  tulip: Tulip | null;
  diagramReason?: string | null;
};

function isRoute(value: unknown): value is Route {
  if (typeof value !== 'object' || value === null || !('geometry' in value) ||
    !('distance' in value) || !('duration' in value) || !('instructions' in value)) return false;
  const { geometry, distance, duration, instructions } = value;
  if (typeof geometry !== 'object' || geometry === null ||
    !('type' in geometry) || geometry.type !== 'LineString' ||
    !('coordinates' in geometry) || !Array.isArray(geometry.coordinates) ||
    geometry.coordinates.length < 2) return false;
  return geometry.coordinates.every((point: unknown) =>
    Array.isArray(point) && point.length === 2 &&
    typeof point[0] === 'number' && Number.isFinite(point[0]) && point[0] >= -180 && point[0] <= 180 &&
    typeof point[1] === 'number' && Number.isFinite(point[1]) && point[1] >= -90 && point[1] <= 90) &&
    typeof distance === 'number' && Number.isFinite(distance) && distance >= 0 &&
    typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 &&
    Array.isArray(instructions) && instructions.length > 0 && instructions.every((item: unknown) => {
      if (typeof item !== 'object' || item === null ||
        !('text' in item) || typeof item.text !== 'string' ||
        !('type' in item) || typeof item.type !== 'string' ||
        !('warning' in item) || typeof item.warning !== 'boolean' ||
        !('tulip' in item) || (item.tulip !== null && !isTulip(item.tulip)) ||
        ('diagramReason' in item && item.diagramReason !== null && typeof item.diagramReason !== 'string') ||
        !('distanceFromStart' in item) || typeof item.distanceFromStart !== 'number' ||
        !Number.isFinite(item.distanceFromStart) || item.distanceFromStart < 0 ||
        !('distanceToNext' in item) || typeof item.distanceToNext !== 'number' ||
        !Number.isFinite(item.distanceToNext) || item.distanceToNext < 0 ||
        !('location' in item) || !Array.isArray(item.location) || item.location.length !== 2) return false;
      return typeof item.location[0] === 'number' && Number.isFinite(item.location[0]) &&
        item.location[0] >= -180 && item.location[0] <= 180 &&
        typeof item.location[1] === 'number' && Number.isFinite(item.location[1]) &&
        item.location[1] >= -90 && item.location[1] <= 90;
    });
}

function MapClicks({ onAdd }: { onAdd: (latitude: number, longitude: number) => void }) {
  useMapEvents({
    click(event) {
      const location = event.latlng.wrap();
      onAdd(location.lat, location.lng);
    },
  });

  return null;
}

function waypointIcon(number: number) {
  return divIcon({
    className: 'waypoint-marker',
    html: `<span>${number}</span>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

function RoundaboutSelector({ tulip, number }: { tulip: RoundaboutTulip | null; number: number }) {
  const [source, setSource] = useState<RoundaboutSource>('combined');
  const available = source === 'combined' ? !!tulip?.combinedTopology :
    source === 'overpass' ? !!tulip?.topology : !!tulip?.osrmPreview;
  const sourceNotice = source === 'osrm'
    ? 'OSRM shows only the driven arc and reported arms; untaken arms are straight bearings and other roads may be missing.'
    : source === 'overpass'
      ? 'Overpass shows mapped roads; some may be missing or not be legal exits.'
      : 'Combined data may contain duplicates or omit roads; do not rely on it without verification.';
  return (
    <div className="roundabout-selector">
      <label className="sr-only" htmlFor={`roundabout-source-${number}`}>Diagram source for instruction {number}</label>
      <select id={`roundabout-source-${number}`} value={source}
        onChange={(event) => {
          const value = event.target.value;
          if (value === 'combined' || value === 'overpass' || value === 'osrm') setSource(value);
        }}>
        <option value="combined">Combined</option>
        <option value="overpass">Overpass</option>
        <option value="osrm">OSRM</option>
      </select>
      {available && tulip ? <TulipDiagram tulip={tulip} source={source} /> :
        <span className="diagram-warning" role="status">{source === 'combined' ? 'Combined' : source === 'osrm' ? 'OSRM' : 'Overpass'} diagram unavailable.</span>}
      <span className="diagram-warning">{sourceNotice} Verify every exit before printing.</span>
      {source !== 'osrm' && <span className="diagram-warning">Nearby lines may be separate roads or unmerged carriageways; verify them on the map.</span>}
      {tulip?.sourcesWarning && <span className="diagram-warning">{tulip.sourcesWarning}</span>}
    </div>
  );
}

function waypointLabel(index: number, count: number) {
  if (index === 0) return 'Start';
  if (index === count - 1) return 'Finish';
  return `Checkpoint ${index}`;
}

function App() {
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const nextId = useRef(1);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [error, setError] = useState('');
  const [tileError, setTileError] = useState(false);
  const [draggedId, setDraggedId] = useState<number | null>(null);
  const [dropTargetId, setDropTargetId] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const dragRef = useRef<{ id: number; pointerId: number } | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [route, setRoute] = useState<Route | null>(null);
  const [routeError, setRouteError] = useState('');
  const [calculating, setCalculating] = useState(false);

  function invalidateRoute() {
    dialogRef.current?.close();
    requestRef.current?.abort();
    requestRef.current = null;
    setCalculating(false);
    setRoute(null);
    setRouteError('');
  }

  async function calculateRoute() {
    if (waypoints.length < 2 || waypoints.length > 50 || calculating) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setCalculating(true);
    setRoute(null);
    setRouteError('');
    try {
      const response = await fetch('/api/routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waypoints: waypoints.map(({ latitude, longitude }) => ({ latitude, longitude })) }),
        signal: controller.signal,
      });
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        throw new Error('The route API returned an invalid response. Check that the API is running.');
      }
      if (!response.ok) {
        const message = typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
          ? data.error : 'The route could not be calculated.';
        throw new Error(message);
      }
      if (!isRoute(data)) throw new Error('The route API returned invalid data.');
      if (requestRef.current === controller) setRoute(data);
    } catch (error) {
      if (requestRef.current === controller) {
        setRouteError(error instanceof Error ? error.message : 'The route could not be calculated.');
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setCalculating(false);
      }
    }
  }

  function moveWaypoint(id: number, targetId: number) {
    const from = waypoints.findIndex((point) => point.id === id);
    const to = waypoints.findIndex((point) => point.id === targetId);
    if (from === -1 || to === -1 || from === to) return;

    invalidateRoute();
    setWaypoints((current) => {
      const sourceIndex = current.findIndex((point) => point.id === id);
      const targetIndex = current.findIndex((point) => point.id === targetId);
      if (sourceIndex === -1 || targetIndex === -1) return current;
      const reordered = [...current];
      const [moved] = reordered.splice(sourceIndex, 1);
      reordered.splice(targetIndex, 0, moved);
      return reordered;
    });
    setAnnouncement(`${waypointLabel(from, waypoints.length)} moved to position ${to + 1}.`);
  }

  function targetAt(x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-waypoint-id]');
    if (!row || !listRef.current?.contains(row)) return null;
    return Number(row.dataset.waypointId);
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    const target = cancelled ? null : targetAt(event.clientX, event.clientY);
    if (target !== null) moveWaypoint(dragRef.current.id, target);
    dragRef.current = null;
    setDraggedId(null);
    setDropTargetId(null);
  }

  function addWaypoint(lat: number, lng: number) {
    invalidateRoute();
    const waypoint = { id: nextId.current++, latitude: lat, longitude: lng };
    setWaypoints((current) => [...current, waypoint]);
    setError('');
  }

  function addCoordinates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (
      latitude.trim() === '' || longitude.trim() === '' ||
      !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180
    ) {
      setError('Enter a latitude from -90 to 90 and a longitude from -180 to 180.');
      return;
    }

    addWaypoint(lat, lng);
    setLatitude('');
    setLongitude('');
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-mark" aria-hidden="true">R</div>
        <div>
          <div className="brand-name">Rally Navigation Tool</div>
          <div className="brand-subtitle">Route planning workspace</div>
        </div>
        <span className="preview-label">Early preview</span>
      </header>

      <main className="workspace">
        <section className="sidebar" aria-labelledby="planner-title">
          <div className="intro">
            <p className="eyebrow">YOUR NEXT ADVENTURE</p>
            <h1 id="planner-title">Plan your route</h1>
            <p>Select points on the map to start planning your rally.</p>
          </div>

          <div className="waypoint-heading">
            <div>
              <h2>Waypoints</h2>
              <p>Drag the handle or focus it and use the arrow keys to change the order.</p>
            </div>
            <span className="count" aria-label={`${waypoints.length} waypoints`}>{waypoints.length}</span>
          </div>

          <div className="waypoint-list">
            {waypoints.length === 0 ? (
              <div className="empty-state">
                <span className="empty-symbol" aria-hidden="true">+</span>
                <strong>Your route starts here</strong>
                <span>Click the map or enter coordinates below to add a point.</span>
              </div>
            ) : (
              <ol ref={listRef}>
                {waypoints.map((point, index) => (
                  <li key={point.id} data-waypoint-id={point.id}
                    className={`${draggedId === point.id ? 'dragging' : ''} ${dropTargetId === point.id && draggedId !== point.id ? 'drop-target' : ''}`}>
                    <button
                      type="button"
                      className="drag-handle"
                      aria-label={`Reorder ${waypointLabel(index, waypoints.length)}; use up and down arrow keys`}
                      onKeyDown={(event) => {
                        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                        event.preventDefault();
                        const targetIndex = index + (event.key === 'ArrowUp' ? -1 : 1);
                        if (targetIndex >= 0 && targetIndex < waypoints.length) {
                          moveWaypoint(point.id, waypoints[targetIndex].id);
                        }
                      }}
                      onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0 || dragRef.current) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        dragRef.current = { id: point.id, pointerId: event.pointerId };
                        setDraggedId(point.id);
                      }}
                      onPointerMove={(event) => {
                        if (dragRef.current?.pointerId === event.pointerId) {
                          setDropTargetId(targetAt(event.clientX, event.clientY));
                        }
                      }}
                      onPointerUp={(event) => endDrag(event)}
                      onPointerCancel={(event) => endDrag(event, true)}
                      onLostPointerCapture={(event) => endDrag(event, true)}
                    >&#8942;&#8942;</button>
                    <span className="point-number" aria-hidden="true">{index + 1}</span>
                    <div className="point-details">
                      <strong>{waypointLabel(index, waypoints.length)}</strong>
                      <span>{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</span>
                    </div>
                    <button
                      className="remove-button"
                      type="button"
                      onClick={() => {
                        invalidateRoute();
                        setWaypoints((current) => current.filter((item) => item.id !== point.id));
                      }}
                      aria-label={`Remove ${waypointLabel(index, waypoints.length)}`}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <p className="sr-only" role="status">{announcement}</p>

          {waypoints.length > 0 && (
            <button className="clear-button" type="button" onClick={() => {
              invalidateRoute();
              setWaypoints([]);
            }}>
              Clear all waypoints
            </button>
          )}

          <div className="route-controls">
            <button className="add-button" type="button" onClick={calculateRoute}
              disabled={waypoints.length < 2 || waypoints.length > 50 || calculating}>
              {calculating ? 'Calculating route...' : 'Calculate driving route'}
            </button>
            <p className="route-help">Select 2 to 50 waypoints, then calculate the route.</p>
            {routeError && <p className="error" role="alert">{routeError}</p>}
            {route && <p role="status">{(route.distance / 1000).toFixed(1)} km &middot; {Math.round(route.duration / 60)} min</p>}
            {route && (
              <button className="instructions-button" type="button" onClick={() => dialogRef.current?.showModal()}>
                Show route instructions
              </button>
            )}
          </div>

          <form className="coordinate-form" onSubmit={addCoordinates} noValidate>
            <h2>Add coordinates</h2>
            <p>Enter decimal degrees to add a point without using the map.</p>
            <div className="coordinate-inputs">
              <label>
                Latitude
                <input type="number" step="any" min="-90" max="90" value={latitude}
                  onChange={(event) => setLatitude(event.target.value)} placeholder="52.09070" />
              </label>
              <label>
                Longitude
                <input type="number" step="any" min="-180" max="180" value={longitude}
                  onChange={(event) => setLongitude(event.target.value)} placeholder="5.12140" />
              </label>
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="add-button" type="submit">Add waypoint</button>
          </form>

          <p className="notice">
            Waypoints and routes are temporary. Saving and PDF export are not available yet.
          </p>
        </section>

        <section className="map-panel" aria-label="Waypoint map">
          <MapContainer center={[52.0907, 5.1214]} zoom={8} scrollWheelZoom className="map">
            <TileLayer
              attribution={'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors | Routing by <a href="https://project-osrm.org/">OSRM</a>'}
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
              eventHandlers={{ tileerror: () => setTileError(true) }}
            />
            <MapClicks onAdd={addWaypoint} />
            {route && (
              <Polyline positions={route.geometry.coordinates.map(([lng, lat]) => [lat, lng])}
                pathOptions={{ color: '#b04e29', weight: 5, opacity: 0.85 }} interactive={false} />
            )}
            {waypoints.map((point, index) => (
              <Marker
                key={`${point.id}-${index}`}
                position={[point.latitude, point.longitude]}
                icon={waypointIcon(index + 1)}
                title={waypointLabel(index, waypoints.length)}
                alt={waypointLabel(index, waypoints.length)}
              />
            ))}
          </MapContainer>
          {tileError && (
            <div className="map-error" role="alert">
              Some map tiles could not be loaded. Check your connection and reload the page.
            </div>
          )}
          <div className="map-hint">Click anywhere on the map to add a waypoint</div>
        </section>
      </main>
      <dialog ref={dialogRef} aria-labelledby="instructions-title">
        <div className="dialog-heading">
          <h2 id="instructions-title">Route instructions</h2>
          <form method="dialog"><button className="dialog-close" autoFocus>Close</button></form>
        </div>
        <p>Partial distances are measured from the previous instruction. Tulips are an early preview; verify all directions and road conditions before use.</p>
        <div className="roadbook-scroll" role="region" aria-label="Route instructions table" tabIndex={0}>
          <table className="roadbook-table">
            <colgroup><col /></colgroup>
            <colgroup span={2} />
            <colgroup><col /></colgroup>
            <colgroup><col /></colgroup>
            <colgroup><col /></colgroup>
            <thead>
              <tr>
                <th scope="col" rowSpan={2}>No.</th>
                <th scope="colgroup" colSpan={2}>Distance</th>
                <th scope="col" rowSpan={2}>Direction</th>
                <th scope="col" rowSpan={2}>Information</th>
                <th scope="col" rowSpan={2}>Distance to go</th>
              </tr>
              <tr>
                <th scope="col">Total</th>
                <th scope="col">Partial</th>
              </tr>
            </thead>
            <tbody>
              {route?.instructions.map((instruction, index) => (
                <tr key={index}>
                  <th scope="row">{index + 1}</th>
                  <td>{(instruction.distanceFromStart / 1000).toFixed(2)} km</td>
                  <td>{((instruction.distanceFromStart - (route.instructions[index - 1]?.distanceFromStart ?? 0)) / 1000).toFixed(2)} km</td>
                  <td className="diagram-cell">{instruction.type === 'roundabout' || instruction.type === 'rotary'
                    ? <RoundaboutSelector number={index + 1} tulip={instruction.tulip && 'kind' in instruction.tulip &&
                      instruction.tulip.kind === 'roundabout' ? instruction.tulip : null} />
                    : instruction.tulip && <TulipDiagram tulip={instruction.tulip} />}</td>
                  <td>{instruction.text}{instruction.warning && <strong> Verification required.</strong>}
                    {instruction.diagramReason && <span className="diagram-warning"> {instruction.diagramReason} Verify on the map.</span>}
                    {!instruction.diagramReason && instruction.tulip && 'kind' in instruction.tulip && instruction.tulip.kind === 'roundabout' &&
                      <span className="diagram-warning"> Incomplete schematic: other roads omitted, exit placement approximate. Verify on the map.</span>}
                    {!instruction.tulip && !instruction.diagramReason && <span className="diagram-warning"> Diagram unavailable; verify the route.</span>}
                  </td>
                  <td>{(Math.max(0, route.distance - instruction.distanceFromStart) / 1000).toFixed(2)} km</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </dialog>
    </div>
  );
}

export default App;
