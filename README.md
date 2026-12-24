# QuickOps - Ops Queue

A small Next.js and TypeScript app for tracking operational requests and assigning them to agents. SQLite keeps the queue and assignments between restarts.

![Queue after assignment](queue-live.jpg)

## Getting started

Use Node.js 22.13 or later (Node 22 LTS recommended).

```bash
npm ci
npm run dev
```

Open http://localhost:3000. The first API call creates `data/queue.sqlite` and loads `seed.json`. There is no additional setup or configuration.

To build and run in production:

```bash
npm run build
npm start
```

Use a different database file by setting `QUICKOPS_DB_PATH` before starting the app. This is also useful for testing with a fresh copy of the seed.

## Tests

```bash
npm test
npm run typecheck
```

The unit tests cover skills, capacity, ordering, agent tie-breaks, input validation, repeat runs and database persistence.

For a separate end-to-end HTTP check, build the app first and run the following from PowerShell 7:

```powershell
npm run build
pwsh -NoProfile -File scripts/verify-live.ps1
```

The script uses its own temporary database, so it does not modify your local queue.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/agents | List agents, skills and available capacity |
| GET | /api/requests | List all requests and their assignment status |
| GET | /api/queue | Return both lists in one consistent snapshot |
| POST | /api/requests | Create a request (201) |
| POST | /api/assign | Run assignment and return a summary (200) |

Example request body for `POST /api/requests`:

```json
{
  "title": "Investigate cache issue",
  "priority": 2,
  "skill": "api",
  "effortPoints": 2
}
```

Invalid input returns HTTP 400 with field-specific errors where applicable. IDs and creation timestamps are generated on the server. Unknown fields are ignored. Unexpected server failures return HTTP 500 without exposing internal errors.

## Expected seed result

| Agent | Requests | Points used |
| --- | --- | --- |
| Anika | R102, R107 | 4 / 4 |
| Dev | R101, R104, R109 | 5 / 5 |
| Mira | R103 | 2 / 3 |

The first run assigns six requests. R105 remains unassigned with `no_matching_skill`; R106 and R108 remain unassigned with `no_capacity`. Running it again assigns zero requests and leaves the state unchanged.

## Design Notes

**Data model.** I kept the database to three tables: agents, requests and metadata. The metadata table tracks whether the seed has been loaded. The request table holds the agent ID and unassigned reason. Capacity is calculated from assigned requests instead of maintaining a separate stored counter.

**Assignment.** The assignment function works on a copy of the queue, in priority, creation time and ID order. Each eligible agent must have the skill and enough remaining points. The agent with the greatest remaining capacity after assignment wins, with the lowest ID resolving ties. I keep this logic separate from the database so the rules are easy to test. SQLite transactions keep assignment runs atomic.

**Assumptions.** Newly created requests wait for a run before receiving an unassigned reason. Titles are trimmed; IDs are compared lexicographically. A second run can reconsider unassigned requests but never modifies assignments that already exist.

**Tradeoff.** The synchronous SQLite API is sufficient for three agents and a small local queue, and avoids additional database dependencies. With more time, I would test simultaneously submitted requests and assignment runs across independent server processes.

## Verification

- All ten automated tests passed, as did the TypeScript check and production build.
- Ten live HTTP checks, including an actual server restart, passed before the dependency security update.
- The updated build passed the automated tests and was checked in the live browser at desktop and narrow widths. The screenshot includes three extra requests created during manual testing; the seed assignments remain unchanged.
- npm audit initially found a vulnerable PostCSS dependency. A targeted override to 8.5.24 resolved the findings while retaining Next.js 15.5.31. The final audit reported zero vulnerabilities.

No required features are knowingly incomplete. The full HTTP script has not been reconfirmed after the security update; live browser verification was completed on the updated application.

Time spent: around 30 minutes on the initial build and verification, followed by a little extra time cleaning up the code and documentation. AI coding assistance was used, as allowed by the assessment.

## Project structure

```
app/          Next.js pages, queue UI and API routes
lib/          Assignment rules, validation and persistence
tests/        Automated tests
scripts/      Optional live HTTP verification
seed.json    Supplied seed data
```
