# Rally Navigation Tool: documentation and decision record

This file records decisions reflected in the current
`experiment/adaptive-junction-matching` branch and how to keep the project
understandable as it evolves. Planned features are identified separately.

## Current decisions

| Decision | Status | Why / implications |
| --- | --- | --- |
| Web frontend and Node.js API use TypeScript | Implemented | A common language supports maintainability; external and file data are still validated at runtime. |
| Select waypoints and route along roads | Implemented | OSRM calculates a driving route rather than requiring the organizer to draw every road segment. |
| Render instructions, distances, and tulip diagrams | Implemented, experimental | The roadbook combines visual and textual cues; diagrams require manual verification and can be unavailable. |
| Save/reopen local route files and print or save PDF | Implemented | A versioned JSON snapshot and browser print dialog avoid accounts and server-side route storage. PDF availability depends on the browser. |
| Defer accounts, shared routes, and a route hub | Planned for later | Keep the current application focused; the future backend and storage design remain open. |
| Use OpenStreetMap tiles, OSRM, Overpass and Nominatim | Implemented defaults | Reuse existing services and map data rather than rebuilding them. OSRM, Overpass and reverse-geocoding endpoints are configurable; verify provider policies, privacy, compatibility and costs. |
| Store a versioned snapshot in the local route file | Implemented | Import restores saved route and instructions without silently recalculating them when map data changes; the snapshot may be stale. |
| Keep generation separate from route/topology retrieval | Future design possibility | The current API combines these responsibilities in one route request; it does not expose a separate intersection-generation endpoint. |

Update this record when decisions change, including alternatives and
consequences. Provider defaults are development choices, not commitments to
use public infrastructure in production.

## Suggested repository documentation

As the project develops, maintain or create:

- `README.md`: purpose, user-facing scope, and links to setup and deeper
  documentation.
- `docs/architecture.md`: C4 C1/C2/C3 diagrams, system boundaries, data flows,
  interfaces, error handling, security/privacy, and future hub boundaries.
- `docs/frontend.md`: frontend setup, map interactions, and route display.
- `docs/api.md`: API setup, route contract, provider integration, and
  operational considerations.
- `docs/tulip-generator.md`: junction data, diagram rendering, and limitations.
- `docs/documentation.md`: the current decision summary and documentation
  maintenance guidance.
- `docs/decisions/`: one short architecture decision record per significant
  decision, with context, decision, alternatives, consequences, status, and
  links to superseding decisions.
- `docs/route-format.md`: a possible dedicated description of the existing
  versioned file schema, validation, compatibility, and future migrations.
- `docs/operations.md`: deployment, provider configuration and terms, monitoring,
  limits, troubleshooting, and dependency updates if a dedicated guide is needed.

Avoid writing speculative setup commands or claiming unimplemented features
exist. The actual documentation locations can be adjusted to repository
conventions as the project develops.

## Decision record template

```markdown
# ADR-NNN: Decision title

Status: proposed | accepted | superseded

## Context
What problem and constraints led to this decision?

## Decision
What was chosen, and what is deliberately out of scope?

## Alternatives
What else was considered, and why was it not chosen?

## Consequences
What becomes easier or harder? Include operational, security, cost, privacy,
licensing, and compatibility consequences where relevant.

## References and follow-up
Link evidence, affected documents, and any superseding ADR.
```

## Keeping the documentation useful

When changing behavior or providers, update the diagrams and affected contracts
in the same change; add or supersede an ADR if the rationale matters later.
Record provider attribution, rate limits, terms, and data-version assumptions
with links to the current official policies. Keep user-facing limitations,
route-file compatibility, and deployment instructions aligned with the actual
release. Document known uncertainty rather than inventing a decision.
