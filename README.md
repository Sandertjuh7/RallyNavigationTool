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
are kept in memory only.
Road routing, the API, saving and PDF export are not implemented yet.

With Node.js 20.19 or later on the 20.x line, or Node.js 22.12 or later,
and npm installed:

```sh
cd frontend
npm ci
npm run dev
```

Open the address printed by Vite. Run `npm run build` to type-check and create
a production build. The preview uses OpenStreetMap's public tile service; review
its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
and choose an appropriate provider before production use.

- [Architecture and C4 diagrams](docs/architecture.md)
- [Documentation guide and decision record](docs/documentation.md)
