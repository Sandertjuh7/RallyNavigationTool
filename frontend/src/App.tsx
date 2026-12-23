import { useRef, useState } from 'react';
import type { FormEvent, PointerEvent } from 'react';
import { divIcon } from 'leaflet';
import { MapContainer, Marker, TileLayer, useMapEvents } from 'react-leaflet';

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

function waypointIcon(number: number) {
  return divIcon({
    className: 'waypoint-marker',
    html: `<span>${number}</span>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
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

  function moveWaypoint(id: number, targetId: number) {
    const from = waypoints.findIndex((point) => point.id === id);
    const to = waypoints.findIndex((point) => point.id === targetId);
    if (from === -1 || to === -1 || from === to) return;

    setWaypoints((current) => {
      const sourceIndex = current.findIndex((point) => point.id === id);
      const targetIndex = current.findIndex((point) => point.id === targetId);
      if (sourceIndex === -1 || targetIndex === -1) return current;
      const reordered = [...current];
      const [moved] = reordered.splice(sourceIndex, 1);
      reordered.splice(targetIndex, 0, moved);
      return reordered;
    });
    setAnnouncement(`Waypoint ${from + 1} moved to position ${to + 1}.`);
  }

  function targetAt(x: number, y: number) {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-waypoint-id]');
    if (!row || !listRef.current?.contains(row)) return null;
    return Number(row.dataset.waypointId);
  }

  function endDrag(event: PointerEvent<HTMLSpanElement>, cancelled = false) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    const target = cancelled ? null : targetAt(event.clientX, event.clientY);
    if (target !== null) moveWaypoint(dragRef.current.id, target);
    dragRef.current = null;
    setDraggedId(null);
    setDropTargetId(null);
  }

  function addWaypoint(lat: number, lng: number) {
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
              <p>Drag the handle or use the arrows to change the order.</p>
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
                    <span
                      className="drag-handle"
                      aria-hidden="true"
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
                    >&#8942;&#8942;</span>
                    <span className="point-number" aria-hidden="true">{index + 1}</span>
                    <div className="point-details">
                      <strong>Waypoint {index + 1}</strong>
                      <span>{point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}</span>
                    </div>
                    <div className="move-buttons">
                      <button type="button" aria-label={`Move waypoint ${index + 1} up`}
                        aria-disabled={index === 0}
                        onClick={() => { if (index > 0) moveWaypoint(point.id, waypoints[index - 1].id); }}>
                        &#8593;
                      </button>
                      <button type="button" aria-label={`Move waypoint ${index + 1} down`}
                        aria-disabled={index === waypoints.length - 1}
                        onClick={() => {
                          if (index < waypoints.length - 1) moveWaypoint(point.id, waypoints[index + 1].id);
                        }}>
                        &#8595;
                      </button>
                    </div>
                    <button
                      className="remove-button"
                      type="button"
                      onClick={() => setWaypoints((current) => current.filter((item) => item.id !== point.id))}
                      aria-label={`Remove waypoint ${index + 1}`}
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
            <button className="clear-button" type="button" onClick={() => setWaypoints([])}>
              Clear all waypoints
            </button>
          )}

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
            Waypoints are temporary. Routing, saving and PDF export are not available yet.
          </p>
        </section>

        <section className="map-panel" aria-label="Waypoint map">
          <MapContainer center={[52.0907, 5.1214]} zoom={8} scrollWheelZoom className="map">
            <TileLayer
              attribution={'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
              eventHandlers={{ tileerror: () => setTileError(true) }}
            />
            <MapClicks onAdd={addWaypoint} />
            {waypoints.map((point, index) => (
              <Marker
                key={`${point.id}-${index}`}
                position={[point.latitude, point.longitude]}
                icon={waypointIcon(index + 1)}
                title={`Waypoint ${index + 1}`}
                alt={`Waypoint ${index + 1}`}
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
    </div>
  );
}

export default App;
