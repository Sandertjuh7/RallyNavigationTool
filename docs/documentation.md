# Rally Navigation Tool: documentation and decision record

Status: planning draft. This file records current decisions and how to keep
the project understandable as it evolves.

## Current decisions

| Decision | Status | Why / implications |
| --- | --- | --- |
| Web frontend and Node.js API use TypeScript | User requirement | Common language and reusable domain definitions; still validate data at runtime. |
| Select waypoints and route along roads | User requirement | The organizer need not manually draw every road segment; a routing service is needed. |
| Render tulip diagrams, instructions, and distances | User requirement | A useful rallybook needs both visual and textual navigation cues. |
| Export a PDF and save/reopen local route files | User requirement | The first release works without accounts or server-side route storage. |
| Defer accounts, shared routes, and a route hub | User requirement | Keep the first release focused while preserving an extensible route model. |
| Use suitable online services behind adapters | Proposed | Reuse existing map, routing, and road data rather than rebuilding them. Verify policies, compatibility, availability, and costs before choosing. |
| Generate PDF in the browser from structured situations | Proposed | Preview and export share the same data, without requiring server-side file storage. Validate layout and accessibility before committing to a library. |
| Store a versioned snapshot in the local route file | Proposed | Reopening a saved route does not silently change its historical route or instructions when map data changes. |
| Keep generation separate from route/topology retrieval | Proposed | The requested API accepts intersection information; provider-specific data does not leak into instruction generation. |

Proposals are not finalized technology selections. Update this record when
decisions change, including alternatives and consequences.

## Suggested repository documentation

As the project develops, maintain or create:

- `README.md`: purpose, user-facing scope, setup and run instructions when
  implemented, links to deeper documentation, and attribution requirements.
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
- `docs/route-format.md`: versioned file schema, validation, provenance,
  compatibility, migration, and example once the schema is specified.
- `docs/operations.md`: deployment, provider configuration and terms, monitoring,
  limits, troubleshooting, and dependency updates once implementation exists.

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
