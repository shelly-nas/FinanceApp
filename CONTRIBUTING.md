# Working on this repo

## Versioning is automatic

You never edit a version number. Every push to `main` is deployed to production
and is a release: its version is derived from the commit messages since the last
release tag (`vX.Y.Z`).

Write commit titles in [Conventional Commits](https://www.conventionalcommits.org)
form. The prefix decides the bump:

| Prefix | Bump | Example |
|---|---|---|
| `fix:` | patch — 1.0.0 → 1.0.1 | `fix: skip duplicate rows on re-import` |
| `feat:` | minor — 1.0.0 → 1.1.0 | `feat: suggest transfers between own accounts` |
| `feat!:` or `BREAKING CHANGE:` in the body | major — 1.0.0 → 2.0.0 | `feat!: drop the legacy upload endpoint` |
| anything else (`docs:` `chore:` `ci:` `test:` `refactor:` ...) | patch | `docs: explain the migration flow` |

An optional scope narrows it: `fix(import): …`, `feat(tags): …`.

Every production deploy removes images no container uses, dangling anonymous
volumes and build cache from the NAS.

### What happens after you push to main

1. `.github/workflows/deploy.yml` works out the version with the shared
   `release-version.yml` (shelly-nas/shared-workflows).
2. The images are built, tagged with the commit and `latest`, and deployed with
   `IMAGE_TAG=<commit>` and `APP_VERSION=x.y.z`.
3. Only after a successful deploy is the commit tagged `vx.y.z` and a GitHub
   Release created with generated notes. A failed deploy leaves no release.

The app shows the running version at the foot of the menu (from `/api/health`).
There is no release pull request any more; `CHANGELOG.md` stops at 2.9.0 and the
GitHub Releases take over from there. The `version` in the `package.json` files is
only what a local run reports.

### Rolling back

*Actions → Finance App Build & Deploy → Run workflow* on a release tag (`v2.9.0`)
or an earlier commit's branch: the images of every commit are in the registry,
so nothing needs rebuilding, and a release tag keeps its version.

Note that a rollback does **not** undo database migrations: an older server
against a newer schema works as long as the change was additive (a new column, a
new table), which is what migrations here should be. A destructive change needs a
deliberate down-migration, so avoid dropping or renaming columns that a running
version still selects.

## Database changes

The schema lives in `database/init.sql` and reference data in
`database/seed.sql`. Both run only on the first start of an empty data volume,
so they build fresh databases (local, CI) but never touch production,
which already holds data. Locally you can always start clean:

```bash
docker compose down -v && docker compose up --build
```

**Every schema change is therefore also a migration**: a numbered file under
`server/migrations/`, which the server applies on startup and records in
`schema_migrations`. Leaving out the migration is what broke the first 1.1.0
release candidate - see `server/migrations/001_align_with_init_schema.sql`:

```
server/migrations/001_add_something.sql
```

Rules that matter from then on:

- **Update `database/init.sql` alongside every migration**, so a fresh install
  and a migrated one end up with the same schema.
- **Number sequentially, no gaps, no duplicates.** CI fails on a duplicate
  number. Two branches both adding `001_` merge cleanly in git and then collide
  in production, where one is recorded as applied and the other silently never
  runs.
- **Write it idempotently** (`IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`). CI
  applies every migration twice and the second run must be a no-op.
- **Additive, wherever possible.** A column the previous version still selects
  cannot be dropped without breaking a rollback.

CI applies the schema to a fresh Postgres on every change, so a broken one fails
before it reaches main.

## Tests

```bash
cd server && npm test    # 67 tests; the database ones skip without DB_HOST
cd client && npm test    # 16 tests
```

Three areas are covered, chosen because a mistake there produces a wrong figure
rather than an error:

- **CSV parsing per bank** (`server/src/utils/parseBankRow.ts`) - five column
  mappings, three date formats, two amount conventions. A misread date files a
  transaction in the wrong month; a misread sign turns spending into income.
- **The summary queries** - the debit/credit sign logic is restated in three
  separate SQL statements, and the transfer exclusion has to hold in the
  summaries while *not* holding in the account balances.
- **Month arithmetic** (`client/src/utils/monthRange.ts`) - stepping across
  month lengths and year boundaries.

The server's database tests need Postgres. Point `DB_HOST`/`DB_PORT`/... at a
throwaway instance; without one they skip rather than fail, so `npm test` works
anywhere. CI provides a service container.

## Local development


```bash
cp .env.example .env      # fill in DB_PASSWORD
docker compose up --build
```

The server applies migrations on startup. Seed the categories once — the
transactions table has a foreign key onto them, so imports fail without:

```bash
docker compose exec server npm run seed
```

`GET /api/health` reports the running version.
