# Rally Navigation Tool

A web application for planning a road-following rally route. The current
frontend lets you select waypoints and display a driving route calculated by
the Node.js API using OSRM, with a preview of text maneuver instructions.

The roadbook includes schematic tulip diagrams for supported junctions.
Routes can be exported to and restored from JSON; the roadbook can be printed
or saved as a PDF through the browser. The route-sharing hub is planned.

- [Frontend documentation](docs/frontend.md): setup, map and waypoint
  interactions, and how the frontend requests and displays routes.
- [API documentation](docs/api.md): setup, route endpoint, OSRM integration,
  configuration, errors, and deployment considerations.
- [Tulip generator](docs/tulip-generator.md): diagram data, rendering, and
  current limitations.
- [Architecture and C4 diagrams](docs/architecture.md).
- [Documentation guide and decision record](docs/documentation.md).
