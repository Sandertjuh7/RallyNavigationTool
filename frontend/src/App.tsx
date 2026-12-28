import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, PointerEvent } from 'react';
import { divIcon } from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { isTulip, TulipDiagram } from './TulipDiagram';
import { isRoute, MAX_ROUTE_FILE_BYTES, parseRouteFile, routeFileName, serializeRoute } from './routeFile';
import type { RoadbookHeader, Route } from './routeFile';
import { reverseGeocode } from './reverseGeocode';

type Waypoint = {
  id: number;
  latitude: number;
  longitude: number;
};

function MapClicks({ onAdd }: { onAdd: (latitude: number, longitude: number) => void }) {
  useMapEvents({
    click(event) {
      const location = event.latlng.wrap();
      onAdd(location.lat, location.lng);
    },
  });

  return null;
}

function FitImportedRoute({ route, waypoints }: { route: Route | null; waypoints: Waypoint[] }) {
  const map = useMap();
  useEffect(() => {
    if (route) map.fitBounds([
      ...route.geometry.coordinates.map(([lng, lat]): [number, number] => [lat, lng]),
      ...waypoints.map(({ latitude, longitude }): [number, number] => [latitude, longitude]),
    ], { padding: [30, 30], maxZoom: 16 });
  }, [map, route, waypoints]);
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
  const geocodeRef = useRef<AbortController | null>(null);
  const importRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [route, setRoute] = useState<Route | null>(null);
  const [routeError, setRouteError] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [importError, setImportError] = useState('');
  const [exportError, setExportError] = useState('');
  const [importedRoute, setImportedRoute] = useState<Route | null>(null);
  const [header, setHeader] = useState<RoadbookHeader>({ title: '', start: null, finish: null });
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState('');

  function lookupLocations(selectedRoute: Route, current: RoadbookHeader) {
    geocodeRef.current?.abort();
    const controller = new AbortController();
    geocodeRef.current = controller;
    const endpoint = import.meta.env.VITE_NOMINATIM_URL || 'https://nominatim.openstreetmap.org/reverse';
    const positions = selectedRoute.geometry.coordinates;
    const tasks = ([
      ['start', positions[0]], ['finish', positions[positions.length - 1]],
    ] as const).filter(([key]) => current[key] === null);
    if (!tasks.length) {
      setLocationLoading(false);
      setLocationError('');
      return;
    }
    setLocationLoading(true);
    setLocationError('');
    void Promise.allSettled(tasks.map(async ([key, point]) => {
      const location = await reverseGeocode(point, endpoint, controller.signal);
      if (!controller.signal.aborted) setHeader((old) => ({ ...old, [key]: location }));
    })).then((results) => {
      if (controller.signal.aborted) return;
      if (results.some((result) => result.status === 'rejected')) {
        setLocationError('Some location names could not be loaded. Check your connection and try again.');
      }
      setLocationLoading(false);
    });
  }

  function invalidateRoute() {
    importRef.current++;
    geocodeRef.current?.abort();
    geocodeRef.current = null;
    setLocationLoading(false);
    setLocationError('');
    setHeader((current) => ({ ...current, start: null, finish: null }));
    dialogRef.current?.close();
    requestRef.current?.abort();
    requestRef.current = null;
    setCalculating(false);
    setRoute(null);
    setRouteError('');
    setExportError('');
    setImportedRoute(null);
  }

  async function importRoute(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const token = ++importRef.current;
    setImportError('');
    try {
      if (file.size > MAX_ROUTE_FILE_BYTES) throw new Error('Route files must be 10 MB or smaller.');
      const saved = parseRouteFile(await file.text(), isTulip);
      if (importRef.current !== token) return;
      invalidateRoute();
      const points = saved.waypoints.map(({ latitude, longitude }) => ({ id: nextId.current++, latitude, longitude }));
      setWaypoints(points);
      setRoute(saved.route);
      setImportedRoute(saved.route);
      const savedHeader = saved.header ?? { title: '', start: null, finish: null };
      setHeader(savedHeader);
      lookupLocations(saved.route, savedHeader);
      setAnnouncement('Route and waypoints loaded.');
    } catch (error) {
      if (importRef.current === token) setImportError(error instanceof Error ? error.message : 'Could not read the route file.');
    }
  }

  function exportRoute() {
    if (!route) return;
    const blob = new Blob([serializeRoute(route, waypoints, header)], { type: 'application/json' });
    if (blob.size > MAX_ROUTE_FILE_BYTES) {
      setExportError('This route is too large to export as a JSON file (maximum 10 MB).');
      return;
    }
    setExportError('');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = routeFileName(header.title);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function calculateRoute() {
    if (waypoints.length < 2 || waypoints.length > 50 || calculating) return;
    importRef.current++;
    geocodeRef.current?.abort();
    setLocationLoading(false);
    setLocationError('');
    setHeader((current) => ({ ...current, start: null, finish: null }));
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
      if (!isRoute(data, isTulip)) throw new Error('The route API returned invalid data.');
      if (requestRef.current === controller) {
        setRoute(data);
        lookupLocations(data, { title: '', start: null, finish: null });
      }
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
            Routes are stored in memory until you export them.
          </p>
          <div className="import-route">
            <button className="instructions-button" type="button" onClick={() => fileInputRef.current?.click()}>
              Load saved route
            </button>
            <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={importRoute} hidden />
            {importError && <p className="error" role="alert">{importError}</p>}
          </div>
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
            <FitImportedRoute route={importedRoute} waypoints={waypoints} />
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
          <div className="dialog-actions">
            <details className="export-menu">
              <summary>Export</summary>
              <div>
                <button type="button" onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  exportRoute();
                }}>JSON</button>
                <button type="button" onClick={(event) => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  const previousTitle = document.title;
                  if (header.title.trim()) document.title = routeFileName(header.title).replace(/\.json$/, '');
                  try {
                    window.print();
                  } finally {
                    document.title = previousTitle;
                  }
                }}>PDF / Print</button>
              </div>
            </details>
            <form method="dialog"><button className="dialog-close" autoFocus>Close</button></form>
          </div>
        </div>
        {exportError && <p className="export-error" role="alert">{exportError}</p>}
        <div className="roadbook-header">
          <div className="roadbook-logo" aria-label="Logo placeholder">Logo</div>
          <div className="roadbook-title">
            <label htmlFor="roadbook-title">Route title</label>
            <input id="roadbook-title" value={header.title} maxLength={160} placeholder="Untitled route"
              onChange={(event) => setHeader((current) => ({ ...current, title: event.target.value }))} />
            <span className="print-title">{header.title || 'Untitled route'}</span>
          </div>
          <div className="roadbook-location"><strong>Start</strong> {header.start ?? (locationLoading ? 'Loading location...' : 'Location unavailable')}</div>
          <div className="roadbook-location"><strong>Finish</strong> {header.finish ?? (locationLoading ? 'Loading location...' : 'Location unavailable')}</div>
        </div>
        {locationError && <p className="location-error" role="alert">{locationError}{' '}
          <button type="button" onClick={() => route && lookupLocations(route, header)}>Try again</button></p>}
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
                  <td className="diagram-cell">{instruction.tulip && <TulipDiagram tulip={instruction.tulip} source="overpass" />}</td>
                  <td>{instruction.text}{instruction.warning && <strong> Verification required.</strong>}
                    {instruction.diagramReason && <span className="diagram-warning"> {instruction.diagramReason}</span>}
                    {!instruction.diagramReason && instruction.tulip && 'kind' in instruction.tulip && instruction.tulip.kind === 'roundabout' && !instruction.tulip.topology &&
                      <span className="diagram-warning"> Incomplete schematic: other roads omitted, exit placement approximate. Verify on the map.</span>}
                    {!instruction.tulip && !instruction.diagramReason && <span className="diagram-warning"> Diagram unavailable; verify the route.</span>}
                  </td>
                  <td>{(Math.max(0, route.distance - instruction.distanceFromStart) / 1000).toFixed(2)} km</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="roadbook-notice">This routebook is computer-generated and may contain mistakes.
          Check the route and diagrams before driving, and always follow real-world road conditions, signs and traffic rules.
          {' '}© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.</p>
      </dialog>
    </div>
  );
}

export default App;
