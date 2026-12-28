# Changelog

All notable changes to `seedcoherent` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.43.0] — 2026-12-28

### Fixed

- **MySQL `SET` columns now emit a member subset, not a single value.** A `SET`
  column was mis-generated as if it were an `ENUM` (one member per row), because
  `parseEnumValues` matches both `enum(...)` and `set(...)`, so a SET column got
  non-null `enumValues` and was categorized `enum`. It now generates a
  comma-joined subset of zero-or-more declared members (`""`, `"a"`, `"a,c"`,
  `"a,b,c"`) — the actual `SET` semantics. The fix keeps the shared `enum`
  category and discriminates on `udtName === "set"` at generation time, the same
  pattern geo columns use for shape, so no emit change and no new category were
  needed, and the DDL-file path benefits for free (`src/infer.ts`,
  `src/mysql-introspect.ts`). A column with a `--distribution` is excluded from
  single-member sampling and falls through to the subset generator.

## [0.42.0] — 2026-12-27

### Added

- **SQL Server `hierarchyid` and `sql_variant`.** The last two commonly-used SQL
  Server scalar types that were flagged `unsupported` (NULL'd, or rejected on a
  NOT NULL column) are now filled (`src/sqlserver-introspect.ts`, `src/infer.ts`,
  `src/sqlserver-emit.ts`).
  - `hierarchyid` gets its own category and a generator that emits valid tree-path
    strings (`/`, `/1/`, `/3/12/`). Emit wraps them as `hierarchyid::Parse(...)` in
    both the live load and the `--out`/`--print` script — a bare `nvarchar` literal
    will not coerce. The wide path domain lets the existing unique-retry loop keep
    `hierarchyid` primary keys distinct with no special-casing.
  - `sql_variant` is filled as `text`: the generated string binds as `nvarchar`,
    which `sql_variant` stores as its base type. No emit change needed.
- **Varied SQL Server spatial shapes.** SQL Server spatial columns are always bare
  `geometry`/`geography` (no declared subtype), so 0.41.0 only ever emitted a plain
  `POINT`. The generator now varies the shape per row: a `geometry` column draws
  across `POINT`/`LINESTRING`/`MULTIPOINT`/`MULTILINESTRING` and a single-ring
  `POLYGON`, while a `geography` column is restricted to always-valid point/line
  shapes built from short local edges. `MULTIPOLYGON` is excluded for `geometry`
  (its independently-drawn rings overlap, which SQL Server stores but then rejects
  as invalid on any spatial method) and polygons are excluded for `geography` (its
  ring-orientation and smaller-than-a-hemisphere rules reject arbitrary rings).
  Postgres and MySQL behavior is unchanged (`src/infer.ts`, `src/types.ts`,
  `src/sqlserver-introspect.ts`).

## [0.41.0] — 2026-12-27

### Added

- **SQL Server spatial types.** `geometry` and `geography` columns are now filled
  with valid geometry instead of being flagged `unsupported` (NULL'd, or rejected
  on a NOT NULL column). This closes the last spatial gap behind the Postgres
  (0.36–0.37) and MySQL (0.39) support, reusing the same `geo` category and WKT
  generator so the inference layer stays dialect-agnostic (`src/infer.ts`,
  `src/sqlserver-introspect.ts`).
  - **Type-derived SRID.** SQL Server stores SRID per value, not per column, so
    there is no schema SRID to introspect; it is derived from the type —
    `geography` requires a valid geographic SRID (`4326`), `geometry` defaults to
    the cartesian unknown SRID (`0`). The generated WKT is wrapped as
    `geometry::STGeomFromText(wkt, srid)` / `geography::STGeomFromText(wkt, srid)`
    — a plain `nvarchar` literal will not coerce — in both the live `--to` load
    and the `--out`/`--print` script paths (`src/sqlserver-emit.ts`).
  - **Always-valid shape.** SQL Server columns carry no subtype (always bare
    `geometry`/`geography`), so the generator emits a plain `POINT`, which is
    valid for `geography` too (avoiding its ring-orientation/validity rules). Both
    coordinates are drawn from `[-90, 90]`, valid as cartesian and as lat/long in
    either axis order.

## [0.40.0] — 2026-12-27

### Fixed

- **SQL Server `xml` columns.** `xml` was folded into the `text` category and
  filled with plain lorem text, which is not well-formed XML — it produced junk
  and failed on a NOT NULL `xml` column with no default. `xml` now has its own
  category and shares the Postgres well-formed-element generator (`src/infer.ts`);
  the generated string is implicitly converted from the `nvarchar` literal on
  insert, so no emit-layer change is needed (`src/sqlserver-introspect.ts`).

## [0.39.0] — 2026-11-20

### Added

- **MySQL spatial types.** `GEOMETRY`, `POINT`, `LINESTRING`, `POLYGON`,
  `MULTIPOINT`, `MULTILINESTRING`, `MULTIPOLYGON`, and `GEOMETRYCOLLECTION`
  columns are now filled with valid geometry instead of being flagged
  `unsupported` (NULL'd, or rejected on a NOT NULL column). This closes the main
  MySQL type-coverage gap behind the Postgres spatial support added in 0.36–0.37,
  and shares its `geo` category and WKT generator so the inference layer stays
  dialect-agnostic (`src/infer.ts`).
  - **Per-column SRID.** The declared SRID is read from
    `information_schema.ST_GEOMETRY_COLUMNS` during introspection
    (`src/mysql-introspect.ts`) and the generated WKT is wrapped as
    `ST_GeomFromText(wkt, srid)` — a plain string literal will not coerce into a
    geometry column — in both the live `--to` load and the `--out`/`--print`
    script paths (`src/mysql-emit.ts`). A column with no declared SRID defaults
    to `0`; servers without the view (older MySQL / MariaDB) are tolerated.
  - **Axis-order safe.** Both coordinates are drawn from `[-90, 90]`, valid as
    cartesian (SRID 0) and as lat/long for SRID 4326 in either axis order, so one
    literal inserts cleanly regardless of the column's SRID convention.

## [0.38.0] — 2026-11-19

### Added

- **`--redact [level]`** replaces PII column values with a constant redaction
  value instead of a realistic fake, so output *visibly* contains no PII — for a
  dataset handed to a vendor, pasted into a ticket, or committed as a fixture.
  Text columns become `[REDACTED]`, nullable columns become `NULL`, and other
  types get a type-safe placeholder (`0`, `false`, the nil UUID, the Unix epoch)
  so the row still inserts. Works in both the from-scratch generate and the
  `--subset` copy. The level — `high` (default for a bare `--redact`), `medium`,
  or `all` — selects which sensitivity tiers are redacted, reusing the existing
  `classifyColumn` PII classifier (`src/pii.ts`).
  - **Join keys are never redacted:** a PK/FK/referenced column keeps a valid,
    consistent value so referential integrity survives. A **unique** PII column
    gets a distinct `[REDACTED-xxxx]` token (text) or an anonymized value
    (non-text) per row rather than a colliding constant.
  - **Explicit intent wins:** a `--column` override and a subset `--preserve`
    are left untouched.
  - Threaded through one chokepoint, `inferGenerator` (`src/infer.ts`), which
    both the generation (`src/generate.ts`) and subset-scrub (`src/subset.ts`)
    paths already call; redacted columns are also frozen against the
    coherence/temporal/status rewrite passes so a redaction isn't overwritten.
  - Exposed as a `redact` field in the config file and a `redact` option on the
    programmatic `seed()` API (`src/index.ts`).

This supersedes the deferred "auto-scrub private-key columns behind a flag"
follow-on from roadmap item 3: private-key *key* columns are handled by
`--scrub-keys` (consistent remap), while `--redact` adds visible redaction for
every other PII column, in both modes.

## [0.37.0] — 2026-11-18

### Added

The last Postgres column types that were still treated as unsupported now
generate a valid literal Postgres coerces on insert — finishing the type-filling
work begun in 0.36.0.

- **PostGIS `geometry` / `geography`** emit a WKT `POINT(lon lat)` literal, with
  coordinates kept in lon/lat range (`-180..180` / `-90..90`) so the same literal
  is valid for `geography` as well as `geometry`. (`categorize` → `geo` in
  `src/introspect.ts`, generated in `src/infer.ts`.)
- **`pg_lsn`** emits a log sequence number as two 32-bit hex halves joined by `/`
  (e.g. `16B3C4D8/0A1F2E00`).
- **`txid_snapshot` / `pg_snapshot`** emit `xmin:xmax:` with `xmin <= xmax` and an
  empty active-xid list — the simplest always-valid form, accepted by both types.
- The offline schema-file parser (`src/schema-file.ts`) categorizes these
  identically to live introspection (the names pass through unaliased to
  `categorize`), so `--schema-file` runs generate them too.
- The type round-trip harness now covers all four across the live-insert and
  SQL-script paths; CI's Postgres service image is `postgis/postgis:16-3.4` so
  `CREATE EXTENSION postgis` is available for the geometry/geography cases.

## [0.36.0] — 2026-11-10

### Added

Four more Postgres column types now generate a valid literal instead of being
treated as unsupported (NULL'd on nullable columns, dropped when defaulted, or
rejected up front on a NOT NULL column with no default/override/covering FK).

- **`bit(n)` / `bit varying(n)`** emit a string of `0`/`1` — exactly `n` bits for
  a fixed-width `bit(n)` (from the column's declared length), a small random width
  for unbounded `bit varying`. (`categorize` → `bitstring` in `src/introspect.ts`,
  generated in `src/infer.ts`.)
- **Built-in geometric types** — `point`, `line`, `lseg`, `box`, `path`,
  `polygon`, `circle` — emit their Postgres text form (`(x,y)`, `{A,B,C}`,
  `<(x,y),r>`, point lists), which Postgres coerces on insert. (`geometric`
  category; shape chosen per `udtName`.)
- **`tsvector` / `tsquery`** emit a lexeme string (space-separated for `tsvector`,
  `&`/`|`-joined for `tsquery`).
- The offline schema-file parser (`src/schema-file.ts`) now aliases
  `bit varying` → `varbit` so `--schema-file` runs categorize these identically
  to live introspection.

PostGIS `geometry`/`geography` and exotics (`pg_lsn`, `txid_snapshot`, …) remain
unsupported. `money`, `interval`, and range types were already generated.

## [0.35.0] — 2026-11-04

### Fixed

Correctness hardening, phase 2 — six more cases, across the emit, introspect, and
generation layers, where generated data was rejected at insert time or stored
silently wrong, on ordinary schemas with no special flags.

- **Narrow integer types no longer overflow their range.** The integer generator capped values at `1_000_000` (or `30000` for the Postgres spelling `int2`) — but every engine stores its *native* type name in `udtName`, so a MySQL/SQL Server `TINYINT` (max 127/255) or `SMALLINT`, or a MySQL `YEAR`, drew values far above its ceiling and the insert was rejected under strict mode / SQL Server. `src/infer.ts` now resolves an inclusive `integerRange` per column from a width table keyed by normalized `udtName` (`int2`/`smallint` → 32767, `tinyint` → 127, `year` → 1901–2155; wider types keep the generic default, so their seeded output is unchanged). The same clamp is applied in the integer branch of `boundedNumber`, so a CHECK bound can't push a value past the column's width either.
- **`NUMERIC(p, s)` no longer overflows its precision without a CHECK.** The `10^(p-s)` magnitude clamp existed only inside `boundedNumber`, which runs only when a CHECK was parsed — so a plain `NUMERIC(5,2)` (max 999.99) or a `price NUMERIC(6,2)` column, with no CHECK, drew from the generator's `100000`/`10000` default and triggered Postgres `numeric field overflow`. That clamp is now a shared `numericMagnitudeLimit` helper applied in the `decimal` type fallback and the `price`/`amount` name rule as well as in `boundedNumber`.
- **SQLite now honors a standalone `CREATE UNIQUE INDEX`.** `src/sqlite-introspect.ts` kept only index origin `'u'` (inline `UNIQUE`) and dropped origin `'c'` (a separate `CREATE UNIQUE INDEX`), so the generator didn't enforce distinctness on that column and emitted duplicates that failed the unique index on load. It now accepts both `'u'` and `'c'` (still skipping the PK's `'pk'` index and expression indexes), matching what the offline DDL parser already did.
- **Postgres `json[]` / `jsonb[]` array elements serialize as JSON, not `[object Object]`.** `arrayElementLiteral` (`src/emit.ts`) special-cased only `Date` and `Buffer`; a JSON object element fell to `String(el)`, emitting the literal `'{"[object Object]"}'` which the column rejects. A non-`Date`/non-`Buffer` object element is now `JSON.stringify`-d (matching the scalar JSON branch) on both the INSERT and COPY paths.
- **MySQL `DATE`/`DATETIME` literals are consistent between the script and the live load.** `mysqlLiteral`'s date formatter rendered in UTC but truncated fractional seconds and appended a time to `DATE` columns, while the live `--to` path handed the raw `Date` to `mysql2` (whose formatting depends on the process/connection timezone) — so a generated script and a live load could store different wall-clock values, and `DATETIME(n)` silently lost sub-seconds. `formatDate` is now column-type aware (`DATE` → `YYYY-MM-DD`, `DATETIME`/`TIMESTAMP` → UTC with fractional seconds preserved), and `toParam` pre-formats a `Date` to that same string instead of deferring to `mysql2`, so both paths emit the identical value.
- **Offline MySQL DDL keeps `ENUM`/`SET` label case.** The schema-file parser (`src/sql-ddl.ts`) lower-cased the whole type text before extracting enum labels, so `ENUM('Active','Pending')` became `active`/`pending` (rejected under a case-sensitive collation) and `ENUM('A','a')` collapsed to a single `'a'`. Labels are now parsed from the original-case type text, matching live introspection.

## [0.34.0] — 2026-11-02

### Fixed

A correctness-hardening pass closing four cases where generated data could be
rejected at insert time (or produced silently wrong). These fixes were authored
as a stacked series but, through a stacked-PR merge mishap, never reached `main`;
they are re-landed here together, rebased onto the `--cardinality` tree.

- **CHECK constraints that co-occur on one column are now layered, not first-match-wins.** `applyCheck` (`src/infer.ts`) previously returned on the first recognized shape, so a column with more than one bound could emit a value violating the others. (1) A membership CHECK combined with a range — `rating IN (1,2,3,4,5) AND rating <= 3` — drew from the full `IN` set and could emit 4 or 5; the set is now filtered to the members that also satisfy the co-present range/length/pattern before drawing. (2) A regex the parser *recognized* but the mini-sampler couldn't build (`\d`, backreferences, …) fell through to the **unconstrained** base generator, emitting free text that failed the pattern; generation now retry-filters the base generator against the real compiled regex instead. (3) `boundedNumber`'s open-ended span (`±1000`) could exceed a `numeric(p, s)` column's magnitude (e.g. `price >= 0` on `numeric(4,2)` emitting ≥ 100); the span is now clamped to `10^(p-s)`.
- **NOT NULL foreign keys are never emitted as `NULL` anymore.** `graph.ts` promised cyclic tables a "nullable/deferred pass" in the generator, but the `cyclic` set it computed was threaded through `streamData` and never read, so two failure modes silently produced an invalid `NULL` (rejected at insert time): (1) a **self-referential NOT NULL FK on the first row** of a table whose PK is *not* a synthetic integer (a `uuid`/`text`/composite key) had no earlier row and no id to peek, so row 0 got `NULL`; it now references its own generated PK. (2) a **cross-table NOT NULL FK whose parent pool is empty** when the child generates — a true NOT NULL FK cycle, or a parent that was `--skip`ped or set to zero rows — was emitted as `NULL`. seedcoherent now **fails fast up front** with a clear message naming each offending `child (cols) → parent` and why (FK cycle vs. parent has no rows), instead of generating SQL the database will reject mid-transaction. New exported `unsatisfiableRequiredFks` (`src/generate.ts`) mirrors the existing `requiredUnsupportedColumns` preflight. A `--cardinality`-bound FK is exempt from the check: its child count is derived from the parent pool, so an empty parent yields zero children rather than a NULL foreign key.
- **`--append` now dedups new rows against the values already in the target.** `streamData` always built its per-constraint uniqueness sets empty, and `planAppend` continued only a **single-column integer** synthetic PK past `MAX(id)` — so growing a table with a `UNIQUE` non-PK column (the classic case: `email`) or a natural/`uuid`/composite PK deduped new rows only against each other, letting them collide with rows already present and fail with a duplicate-key error. `planAppend` now pulls a bounded sample of each grown table's existing rows (new optional `existingUnique` on `AppendContext`) and `streamData` pre-seeds every unique set (PK included) from it, so a newly generated value — including a non-integer PK that `startIds` can't continue — can't duplicate an existing one.
- **Uniqueness no longer gives up prematurely, and a short table is no longer silent.** The per-row retry budget for finding a fresh value against a UNIQUE constraint was a fixed 25 random draws — for a domain only a little larger than the row count (26 distinct values, 26 rows) that missed the last free value ~37% of the time, stopping the table early even though a valid value existed. The budget is now 200 (the same miss drops below 0.1%), and when a table still finishes short of its requested count — a genuinely exhausted domain — seedcoherent prints a stderr warning naming the table and the produced-vs-requested counts instead of under-generating silently.
- **Partitioned tables that might not route now warn up front.** A table partitioned by a key seedcoherent can't confine to a covered partition — hash, an expression key, a multi-column key, or unparseable RANGE/LIST bounds — with no `DEFAULT` partition could generate rows that no partition accepts, failing the insert. Such a table now prints a one-time stderr warning explaining the risk and how to fix it (add a `DEFAULT` partition, or pin the key with `--column`), via the new exported `unroutablePartition` helper (`src/generate.ts`). It's a warning, not an error, because coverage may in fact be complete (e.g. all hash remainders present).

## [0.33.0] — 2026-10-31

### Added

- **`--cardinality`: bound how many children each parent collects.** `--distribution` shapes *how lopsided* a foreign-key fan-out is, but it can't *bound* it — each child still independently samples a parent, so there was no way to say "every user has 1–3 orders," "each order has exactly 3 line items," or enforce a 1:1 relationship. `--cardinality <childTable.fkColumn>=<spec>` adds the missing assignment model: `spec` is an exact count (`order_items.order_id=3`) or an inclusive range (`orders.user_id=1-3`), and seedcoherent draws a per-parent count in `[min, max]`, assigns parents to children so every parent lands in range, and **derives the child table's row count** from the sum of those draws (so a `--rows` for that table is ignored, with a one-time stderr note). `min=0` lets some parents be childless; an exact count on a `UNIQUE` foreign key yields a true 1:1. New `src/cardinality.ts` holds the resolution + assignment (`resolveCardinality`, `buildAssignment`, `perParentCounts`, `derivedRowCount`), consumed by `streamData` (which builds the parent→child assignment over the already-generated parent pool and indexes it by row position, so the UNIQUE-retry loop stays idempotent) and by the dry-run plan (`buildPlan`, which reports the exact derived count analytically from parent counts). Draws run through a per-table RNG seeded from `--seed` salted by the table key, isolated from the main generation stream, so a cardinality run leaves every non-cardinality column's seeded output byte-identical and the plan's count matches a seeded run exactly. Guards reject two specs on one table, a spec that also carries a `--distribution`, and a self-referential FK; a user `--cardinality` suppresses a profiled fan-out distribution on the same column. Pure generation logic — no engine emit/introspect/subset change, so it works across Postgres, MySQL, SQLite, and SQL Server alike.

### Fixed

- **SQL Server: live inserts failed under modern `mssql`/`tedious`.** Three long-standing bugs in the SQL Server engine, surfaced once the integration suite ran in CI: (1) **Transaction control** was issued as bare `BEGIN TRANSACTION`/`COMMIT`/`ROLLBACK` batches through the pool, which `tedious` ≥19 now rejects with "mismatching number of BEGIN and COMMIT statements" — it guards every request against leaving `@@TRANCOUNT` changed. `MssqlConnection` now drives mssql's `Transaction`/`Request` API (it intercepts those statements) so every insert shares the transaction's one connection. (2) **`SET IDENTITY_INSERT ON` was issued as its own statement** before the INSERT, but that setting doesn't carry across separate requests on a transaction, so explicit identity values were rejected ("IDENTITY_INSERT is set to OFF"); it's now prefixed into the same batch as each INSERT. (3) **`IN (...)` CHECK constraints were ignored**: SQL Server stores them as an expanded OR-chain of equalities (`[tier]='free' OR [tier]='pro' …`) that the check parser didn't recognize, so a constrained column generated out-of-domain values the database rejected — `normalizeMssqlCheck` now collapses that chain back into the membership form the parser reads. The four SQL Server integration tests now pass against `mssql/server:2022`.

## [0.32.1] — 2026-10-31

### Fixed

- **Array literals now format their elements correctly.** A `date[]`/`timestamp[]`/`timestamptz[]` column generated JS `Date` elements that were emitted via `String(el)` — producing `Wed Jan 01 2025 …` instead of the ISO form the scalar path already uses — so Postgres rejected the insert; `bytea[]` elements were mangled the same way. And the SQL-script (`--out`/`--print`) array path escaped only `"` and `\`, never `'`, so a text element containing an apostrophe broke out of the surrounding `'{…}'` literal. Both array paths (SQL literals and `COPY`) now run every element through one shared `arrayElementLiteral` that mirrors the scalar formatting — `Date` → ISO, `Buffer` → `\x…` hex, `null` → the unquoted `NULL` marker — and the SQL array literal escapes `'` across the whole value. (Correctness hardening, phase 1: emit-layer value formatting.)

## [0.32.0] — 2026-10-30

### Added

- **`--demo`: a no-database quickstart.** `npx seedcoherent --demo` runs the full generate path against a **bundled** example schema and prints coherent, referentially-correct sample rows to stdout — no connection string, no `-o`, no flags. It removes the first-run cost ("have a database with a schema ready") that filtered out anyone evaluating the tool in 30 seconds. The schema is a small e-commerce shape (a self-referential `categories` tree, `users`, `products`, `orders`, `order_items`) with foreign keys, a `UNIQUE`, and `CHECK`-based enums — enough to show referential coherence. Implementation is a thin pre-processor over the existing offline (`--schema-file`) path: `--demo` satisfies the offline branch so no connection is required, feeds `runOffline` the bundled `DEMO_SCHEMA_DDL` (new `src/demo.ts`, kept in sync with `examples/demo-sqlite.sql` — it lives in `src/` as a string because only `dist/` is published), defaults the dialect to SQLite, and prints `formatPlan`'s sample-rows view to **stdout** (where `--dry-run` prints the same plan to stderr). It rejects a connection string, `--schema-file`, and the write-mode flags the offline path already rejects. (Growth item #41.)

## [0.31.0] — 2026-10-29

### Added

- **Reproducible `--sample` under `--seed`, and `--sample-rate` for per-table fractions.** Closes the two follow-ons v0.28.0 deferred when it added `--sample`. (1) `--sample` was non-deterministic; passing `--seed <n>` now makes the random draw **reproducible** across runs and engines. A new shared `sampleOrder(table, sample, seed)` helper (`src/subset.ts`) decides the root-selection ordering, and each engine renders its `seeded` mode as a deterministic hash of the seed concatenated with the row's primary key — Postgres `md5(…)`, MySQL `MD5(CONCAT_WS(…))`, SQL Server `HASHBYTES('MD5', CONCAT_WS(…))`, and SQLite a registered deterministic `seedhash` UDF (SQLite's `RANDOM()` takes no seed). A root table with no primary key can't be hashed, so its sample stays random even under `--seed`, with a one-time stderr note. The seed is threaded from `config.seed` through `collectSubset` into `RowFetcher.fetchRoots` (new optional `seed` arg). (2) New repeatable `--sample-rate <table>=<fraction>` flag (`0 < f ≤ 1`, parsed by `parseSampleRateSpecs` in `src/config.ts`) samples a **fraction** of a root's matching rows instead of the fixed `--subset` count: `collectSubset` calls a new `RowFetcher.countRows` and seeds `ceil(fraction × matches)` rows, forcing sampling for just that table. It composes with `--where` (fraction applies after filtering) and `--seed`, and lets you sample some roots while taking others as the first N. Like `--where`, a rated table must still be named in `--subset` (its count is then ignored). (Roadmap item 6 follow-ons; only per-table *counts* — already expressible via `--subset` + `--sample` — are not a new flag.)

## [0.30.0] — 2026-10-29

### Added

- **`--scrub-keys`: automatically anonymize key columns that look like PII.** Since v0.25.0, when a column that `--subset` copies **verbatim** to keep joins valid (a primary key, FK column, or FK-referenced column) is itself personal data — the classic case being an email used as a primary key — seedcoherent prints a stderr warning naming the leaky columns and the exact `--anonymize` invocation that would scrub them. `--scrub-keys` does that for you: before copying (and before `--scan`), it folds every column `privateKeyColumns` would name into the effective `--anonymize` set, so the existing group-remap path in `anonymizeAll` scrubs each join key consistently — every table holding the value maps it to the same fake, so foreign keys still resolve. Because the leaky columns are now forced, the warning self-suppresses and `--scan` reports them as `scrub` instead of a verbatim `key`/`⚠`. Within a single run the remap is already consistent on its own; pair `--scrub-keys` with `--secret` so the same real value maps to the same fake across **separate** extracts. Pure CLI wiring over existing behavior — `privateKeyColumns`, `anonymizeAll`, and all four engine adapters are untouched. (Completes the v0.25.0 deferred follow-on.)

## [0.29.0] — 2026-10-29

### Added

- **`--children`: pull child rows via downward FK traversal.** By default `--subset` walks the FK graph **upward** — each collected row drags in the parent rows it references, so the slice stays referentially complete. `--children` adds the opposite direction: `collectSubset` builds a reverse FK index at startup and, for every collected row, also pulls the rows that reference it, running a full bidirectional BFS (upward parents + downward children) until a deduplication fixpoint. Useful when you want a root row *and* everything hanging off it (an account and all its orders, events, and sessions) rather than just its ancestors. No change to the `RowFetcher` interface or any per-engine implementation — `fetchByKeys` already works in both directions.

## [0.28.0] — 2026-10-29

### Added

- **`--sample`: pick subset root rows at random.** By default `--subset orders=500` takes the oldest 500 rows (`ORDER BY <pk> LIMIT n`), which skews an extract toward the earliest-created records. `--sample` instead draws each root table's `n` rows at random — `ORDER BY random()` (Postgres), `RAND()` (MySQL), `RANDOM()` (SQLite), or `NEWID()` (SQL Server) — for a more representative subset. It is a single switch that applies to **all** `--subset` roots and composes with `--where` (the predicate filters first, then `n` rows are sampled from the matches); only root selection changes, so the upward FK closure still pulls referenced parents by exact key. The sample is **non-deterministic** — each run returns a different set. Threaded through `collectSubset` into each engine's `RowFetcher.fetchRoots`. (Roadmap item 6; per-table sampling, sample rates, and reproducible/seeded sampling are deferred.)

## [0.27.0] — 2026-10-28

### Added

- **`--where`: filter which subset root rows are seeded.** By default `--subset orders=500` takes the oldest 500 rows (`ORDER BY <pk> LIMIT n`). `--where <table>=<predicate>` injects a raw-SQL predicate into a root table's seed query so you can pull a targeted slice — e.g. `--where orders="created_at > now() - interval '30 days'"` or `--where users="tenant_id = 42"`. The flag is repeatable (one predicate per root table), splits on the **first** `=` so predicates may themselves contain `=`, and only applies to tables named in `--subset`; the upward FK closure still pulls every referenced parent row unfiltered, so the slice stays referentially complete. The predicate is **raw SQL executed against the source database** — same trust model as the connection string; only pass operator-trusted input. Threaded through `collectSubset` into each engine's `RowFetcher.fetchRoots` (Postgres, MySQL, SQLite, SQL Server). New exported helper `parseWhereSpecs` in `src/config.ts`. (Roadmap item 5.)

## [0.26.0] — 2026-10-28

### Added

- **`--scan`: a pre-copy privacy report.** Before copying any data, `--scan` introspects the schema and prints one row per column — its PII classification (`classifyColumn`, `src/pii.ts`) and the action `--subset` would take: `scrub` (faked), `keep` (passed through via `--preserve`), or `key` (passed through because it's a PK/FK/FK-referenced column). It reads **no source rows and writes nothing** — so it needs no `--to`/`--out` — and reflects your `--anonymize`/`--preserve`/`--link` flags. Rows where PII would be copied verbatim are marked `⚠`, with a summary footer, for security-team sign-off. `--subset` is required (scan is subset-mode; row counts are ignored); `--json` emits the report as JSON instead of a table. The keep-vs-scrub decision is now a single shared helper (`columnDecision`) that both `anonymizeAll` and the new exported `scanSubset(schema, config)` / `formatScanReport(rows)` consume, so the report can't drift from the copy. (Roadmap item 4.)

## [0.25.0] — 2026-10-28

### Added

- **Warn when a preserved join key is itself PII.** `--subset` copies join keys (primary keys, FK columns, and FK-referenced columns) to the target **verbatim** so referential integrity holds — but if such a key is personal data (the classic case: an email used as a primary key), its real values would reach staging unscrubbed. seedcoherent now runs every preserved key column through `classifyColumn` (`src/pii.ts`) and prints a stderr warning naming the leaky columns, their PII category, and the exact `--anonymize` invocation that would scrub them consistently across every join. It is **warn-only** — nothing is blocked or changed — and columns already named in `--anonymize` are excluded. New exported helper `privateKeyColumns(schema, config)` in `src/subset.ts`. (Roadmap item 3; auto-scrubbing such keys behind a flag is a deferred follow-on.)

## [0.24.0] — 2026-10-28

### Added

- **PII detection module (`src/pii.ts`): `classifyColumn` and `piiGenerator`.**
  A new source of truth for "is this column personal data?" — `classifyColumn(table, col)` returns `{ category, sensitivity }` (or `null`) from an ordered catalog of 17 PII categories keyed on column names, matching the same heuristic `infer.ts` uses for generation. Sensitivity tiers: **high** (SSN, tax_id, passport, drivers_license, national_id, bank_account, credit_card, password, date_of_birth), **medium** (email, phone, person_name, street_address, ip_address, iban, routing_number), **low** (geo). This lays the groundwork for a `--scan` pre-copy privacy report (roadmap item 4) and private-key warnings (item 3), both of which consume `classifyColumn`.
- **Realistic anonymization for SSN, tax ID, passport, driver's license, national ID, bank account, and routing number columns.** These categories previously fell through to generic lorem-word fakes. `piiGenerator` now provides shape-preserving Faker generators (e.g. `###-##-####` for SSN, `##-#######` for EIN/TIN, 9-char alphanumeric for passports) that `infer.ts` hooks before its own name-rule table. The `--subset --anonymize` path (including `--secret` deterministic anonymization) picks these up automatically — no new flags required.
- **Shared name-matching module (`src/match.ts`).** The column-name normalization and matching helpers (`norm`, `tokenize`, `ctxFor`, `has`, `tok`, `or`) previously private to `infer.ts` are now exported from a dedicated module so `pii.ts` and future modules share one implementation.

## [0.21.0] — 2026-09-18

### Added

- **`--on-conflict update` makes the generated SQL seed a true upsert — a
  re-run refreshes existing rows with the new values instead of skipping them.**
  The existing `--on-conflict skip` leaves the original row untouched when a key
  collision is detected; `update` overwrites it. The conflict target is the
  table's primary key if it has one, otherwise its first unique constraint.
  Non-key, non-generated columns are placed in the SET clause; the key columns
  and any identity/generated columns are omitted (they either triggered the
  conflict or are server-managed). When the table has no usable conflict target
  or no updatable columns, the behavior falls back to `skip`. Rendered per
  dialect: Postgres emits `ON CONFLICT (col, …) DO UPDATE SET col = EXCLUDED.col,
  …`; MySQL emits `ON DUPLICATE KEY UPDATE col = VALUES(col), …` (no explicit
  target — MySQL fires on any unique/PK violation); SQLite (3.24+) emits
  `ON CONFLICT(col, …) DO UPDATE SET col = excluded.col, …` after the VALUES
  block without the `OR IGNORE` prefix. Like `skip`, `update` applies to the
  SQL-script path only (`--format sql` with `--out`/`--print`). Also settable as
  `"onConflict": "update"` in the config file and as `{ onConflict: "update" }`
  on the library's `.toSQL()`.

## [0.20.1] — 2026-09-12

### Fixed

- **MySQL 8.4 `CHECK (col IN (...))` constraints are honored again — the domain
  had been silently dropped, so generated rows violated the check on insert.**
  MySQL 8.4 backslash-escapes the quotes in a stored `CHECK_CLAUSE`
  (`_utf8mb4\'x\'`) where 8.0 stored them bare (`_utf8mb4'x'`), which defeated the
  charset-introducer strip in the clause normalizer: the `IN (...)` list no longer
  parsed, the membership set was lost, and a non-enum text column constrained only
  by a `CHECK` was filled with out-of-domain values that the server (which still
  enforces the check) then rejected. The normalizer now unfolds the `\<ch>`
  escapes first, so a clause parses identically on 8.0 and 8.4. Surfaced as CI
  went red when the `mysql:8` image rolled from 8.0.x to 8.4.x.

## [0.20.0] — 2026-09-11

### Added

- **`--on-conflict skip` makes the generated SQL script re-runnable, so the same
  seed can be applied to a shared or long-lived dev database more than once
  without wiping it first.** A generated script is a plain list of `INSERT`s, so
  applying it twice failed on the second run — the primary/unique keys already
  existed. The new flag rewrites those inserts to skip a row whose key is already
  present instead of erroring, rendered per dialect: Postgres appends
  `ON CONFLICT DO NOTHING` after each `VALUES`, MySQL emits `INSERT IGNORE`, and
  SQLite emits `INSERT OR IGNORE` (the sole action today is `skip`). Because it
  only rewrites the generated statements, it applies to the SQL-script path
  alone — pair it with `-o <file>` or `--print` under the default `--format sql`;
  a direct live insert, `--to`, and `csv`/`ndjson` produce no script to rewrite
  and are rejected up front with a pointer. Also settable as an
  `"onConflict": "skip"` field in the config file, and as `{ onConflict: "skip" }`
  on the library's `.toSQL()`. Output with the flag absent is byte-identical to
  before.

## [0.19.0] — 2026-09-10

### Added

- **Status coherence: a lifecycle `status` column now agrees with the event
  timestamps it implies, so a `pending` order stops carrying a `delivered_at` and
  a `cancelled` one always has its `cancelled_at`.** Every date/timestamp column
  was drawn independently of the status column, so a row could come out
  constraint-valid but nonsensical — `status = 'pending'` with a non-null
  `shipped_at`, or `status = 'cancelled'` with a null `cancelled_at`. Like the
  temporal and intra-row coherence passes, this runs automatically as a post-pass
  over each generated row: when a `status`/`state`/`phase`/`stage` column has a
  bounded label domain (a Postgres/MySQL enum, or a `CHECK (col IN (...))`), each
  label is mapped onto the date/timestamp column that marks reaching it
  (`shipped` → `shipped_at`, `cancelled` → `cancelled_at`; the shortened
  `ship_date` form is matched too). The label declaration order is read as the
  lifecycle, so a `delivered` order has both `shipped_at` and `delivered_at` set
  (each dated at or after the row's creation time from the temporal pass), while
  a `pending` one has neither. "Branch" states that abort the flow (cancelled,
  refunded, rejected, failed, …) are recognized separately: on a branch state its
  own marker is set and the sibling branches' markers are cleared, but the
  progress markers are left as generated, since how far the row advanced before
  aborting is unknowable. A marker that is `NOT NULL` can't be cleared and is left
  as-is; user-pinned (`--column`) and partition-key columns are never touched.
  Draws come from a dedicated seeded Faker stream, so schemas without a
  status-plus-marker shape are byte-identical to before under `--seed`.

## [0.18.1] — 2026-08-23

### Fixed

- **MySQL now honors `CHECK (col IN (...))` constraints, so generated rows stop
  violating the one CHECK shape MySQL users reach for most.** Membership checks
  are how an enum-like text column pins its domain without an `ENUM` type —
  `CHECK (status IN ('open','closed'))`, `CHECK (tier IN ('free','pro'))`. The
  shared check parser only recognized the Postgres-normalized form
  (`col = ANY (ARRAY[...])`); SQLite quietly rewrote its native `IN`-lists into
  that shape first, but MySQL didn't, so a MySQL `IN`-list check was read from
  `information_schema` and then silently dropped. The generator, seeing no
  constraint, drew arbitrary strings — and MySQL 8.0.16+ rejected the insert.
  The `IN`-to-`ANY(ARRAY[...])` rewrite is now a single shared step both engines
  run, so a MySQL membership check lands in the same code path as Postgres and
  SQLite: the generator draws only from the allowed set. Numeric-range and
  length checks were already honored and are unchanged; this closes the
  membership gap. It applies to live MySQL introspection and to the MySQL
  `--schema-file` DDL path. Runs against schemas without MySQL `IN`-list checks
  are byte-identical to before under `--seed`.

## [0.18.0] — 2026-08-20

### Added

- **`--profile` learns the shape of an existing database and generates data to
  match it — no more hand-tuning every knob.** The distribution, null-rate, and
  temporal flags each bend generated data toward production, but only once you've
  measured production and typed each number in yourself. `--profile` measures it
  for you: pointed at a *populated* database, it samples the existing rows right
  after reading the schema and derives the matching config — the real per-column
  `NULL` fraction of every nullable column; the observed value spread of every
  low-cardinality categorical column (an enum, a boolean, a `status`/`plan`), as a
  `weighted` distribution; the foreign-key fan-out skew, emitted as a `zipf`
  distribution when the children-per-parent spread follows a power law (fitted by
  least-squares on the log rank/frequency curve) and left `uniform` when it
  doesn't; and the real min/max of creation timestamps as the `--since`/`--until`
  window. It then generates fresh, fully synthetic rows shaped like that — "make
  me 100k rows that look like production, but fake" is one flag. High-cardinality
  columns (emails, names, ids) are never weighted, so no real values leak into the
  output. Profiling is **read-only** (aggregate `SELECT`s only; it never writes to
  the source) and layers *beneath* your own settings — any `--distribution`,
  `--null-rate`, `--since`/`--until`, `--column`, or config-file entry you pass
  wins, and profiling fills only what you left unspecified. It composes with
  `--append` and works on Postgres, MySQL, and SQLite; it's rejected against
  `--schema-file` (no data to read) and `--subset` (a different mode). A companion
  `--profile-out <file>` writes the derived config to JSON and exits without
  generating, so the inferred shape is inspectable, editable, and reusable later
  via `--config` — even offline against a `--schema-file`. Unseeded runs stay
  byte-identical for anyone not opting in.

## [0.17.0] — 2026-08-18

### Added

- **`--null-rate` controls how often a nullable column is left `NULL`, per
  column.** Nullable columns were nulled at a single fixed rate for every column,
  so generated data lost the shape real tables have — a `deleted_at` that's empty
  on nearly every live row, an optional `middle_name` present maybe a third of
  the time, a `notes` column that's always filled. `--null-rate <col>=<0..1>` now
  sets that fraction per column: `--null-rate users.middle_name=0.7
  orders.deleted_at=1 users.notes=0` leaves 70% of middle names empty, every
  `deleted_at` `NULL`, and every `notes` populated. Columns are matched by
  `table.column`, `schema.table.column`, or a bare `column` — the same precedence
  `--distribution` and `--column` use — and the rate applies only where a `NULL`
  is already valid: `NOT NULL`, primary-key/unique, partition-key, and
  foreign-key columns are untouched (an FK still points at a real parent). The
  same knob is a `nullRates` map in the config file and a `nullRates` field on the
  programmatic `seed()` API; out-of-range rates are rejected up front alongside
  the existing temporal/locale validation. A run that configures no rate is
  byte-identical to before under `--seed`, so nothing changes for anyone not
  opting in.

## [0.16.0] — 2026-08-15

### Added

- **A programmatic API returns the generated rows in memory — no subprocess, no
  files.** Everything was CLI-only: the sole way to get rows out was to shell out
  and read back a SQL script, CSV, or NDJSON. `seedcoherent` now ships a Node/
  TypeScript entry point, so a test suite can `import { seed }` and get the same
  coherent, referentially-correct rows as data:

  ```ts
  import { seed } from "seedcoherent";

  const { data } = await seed({
    ddl: schemaString,           // or schemaFile: "schema.sql", or connection: "postgres://…"
    rows: { users: 100, orders: 500 },
    seed: 42,
  });
  data.users;  // -> [{ id: 1, email: "…", first_name: "…", … }, …]
  ```

  The schema comes from one of three mutually-exclusive sources — an inline `ddl`
  string, a `schemaFile` path, or a live `connection` (introspected read-only and
  closed before the call resolves). Every generation knob the CLI has is a field:
  `rows`, `defaultRows`, `seed`, `locale`, `since`/`until`, `skip`,
  `distributions`, and per-column `columns` overrides, plus `dialect`/
  `schemaDialect`/`schemas`. The result carries an ergonomic `data` map (keyed by
  table name for destructuring — schema-qualified only when a bare name collides
  across schemas), an ordered `tables` array with schema/key/column metadata, and
  a `toSQL(dialect?)` method that renders the dataset as a runnable script in any
  of the three SQL flavors. The same up-front validation the CLI does (temporal
  window, locale, unsynthesizable required columns) throws before any rows are
  built. The package now exposes `main`/`types`/`exports`; the CLI is unchanged.

## [0.15.0] — 2026-08-13

### Added

- **`--format csv|ndjson` writes the generated data as plain files, not SQL.**
  Every mode's `-o`/`--print` path produced a runnable SQL script — the only way
  to get rows out was through a database's SQL dialect. `--format csv` and
  `--format ndjson` now emit the data itself instead: CSV with an RFC-4180 header
  row, or newline-delimited JSON, so the same coherent, referentially-correct
  rows can feed a spreadsheet, a data lake, a `COPY FROM`, or a language-native
  test fixture with no database in the loop. Because CSV is inherently one table
  per file, both formats write **one file per table** into the directory passed
  as `-o` (`./seed/users.csv`, `./seed/orders.csv`), created if missing and
  schema-qualified in the filename only when a bare table name would collide.
  Serialization is identical whatever the source engine (Postgres, MySQL,
  SQLite): timestamps become ISO-8601, binary becomes base64, and `json`/array
  columns stay native JSON in NDJSON / a compact JSON string in CSV. Since these
  formats produce files, the database-only destinations (`--print`, `--to`,
  direct insert, `--truncate`) are rejected up front with a pointer to
  `-o <dir>`. Works with generate, `--schema-file`, `--append`, and `--subset`
  alike, and is also a `format` field in the config file. The default,
  `--format sql`, is byte-identical to before.

## [0.14.0] — 2026-08-13

### Added

- **`--locale <code>` generates values in a language/region other than US
  English.** Every generated value already came from Faker, but always in its US
  English locale — so a German or Japanese schema still got American names,
  US-format phone numbers, and English country names. `--locale de` (or `fr`,
  `pt_BR`, `en_GB`, … — any of Faker's 70-plus locales) now drives names, emails,
  usernames, companies, phone numbers, and address parts in that locale, with
  English as a fallback for any category a locale doesn't cover. Also available
  as a `locale` field in the config file, and validated up front so an unknown
  code fails before connecting, listing the valid ones. Intra-row **name**
  coherence (a row's `full_name`/`email`/`username` deriving from its own first +
  last name) is locale-aware and applies everywhere. The US-specific **address**
  coherence — a `zip` that falls inside its `state`, a `city` that really sits in
  it, `country = "United States"` — relies on en_US's postcode-by-state data,
  which Faker has no equivalent of for other locales, so it applies only to the
  default and an explicit `en_US`; under another locale the address columns are
  still generated in-locale but without that cross-field guarantee. Default
  (unqualified) runs are byte-identical to before.

## [0.13.0] — 2026-08-11

### Added

- **`--link` keeps denormalized copies consistent through anonymization.**
  Subset+anonymize already remaps *foreign-key* join groups consistently (both
  sides of an FK move together via `--anonymize`), but real schemas often carry
  a value no foreign key ties back to its source — a user's email copied into
  `orders.customer_email`, a status duplicated across tables. Scrubbed
  independently, those copies diverged, breaking any informal join on the value.
  `--link users.email=orders.customer_email` (repeatable; each flag value is one
  `=`-joined group) now groups such columns so they share a single value
  mapping: the same original scrubs to the same fake in every linked column, and
  distinct originals stay distinct. A pattern may match many columns (a bare
  `--link email` links every `email` column) and overlapping groups merge. Join
  keys stay the province of `--anonymize`, so a link naming a key column is
  rejected with a pointer to it. Also available as a `link` array-of-groups in
  the config file.

## [0.12.0] — 2026-08-05

### Added

- **JSON/JSONB columns now generate name-shaped structures, not one opaque
  stub.** A live database only tells us a column is `json`; its *name* is the
  only hint about what it holds — exactly as with scalar columns. So the
  generator now reads the name: an `address` column gets a structured
  `{street, city, state, zip, country}`, `tags`/`labels` get a JSON string
  array, `permissions`/`scopes` a role array, `settings`/`preferences` a small
  `{theme, language, notifications}` object, `geo`/`coordinates` a `{lat, lng}`
  pair, `dimensions` a `{width, height, unit}`, `contact` an `{email, phone}`,
  `pricing` an `{amount, currency}`, and `profile` a `{bio, avatar, website}`.
  Anything unrecognized falls through to a generic attribute bag. This extends
  the tool's "column names drive realistic content" identity to structured
  columns, which previously all got the same `{id, value}` placeholder.

### Fixed

- **A JSON column holding an array now emits a JSON array, not a Postgres
  array.** On the Postgres emitters (both the multi-row `INSERT` and the
  streaming `COPY` path) a JavaScript array was formatted as a Postgres array
  literal `{"a","b"}` regardless of column type — invalid for a `jsonb` column,
  which needs `["a","b"]::jsonb`. The emitter now checks the column's json
  category before its array-literal branch, so a `jsonb` array column
  serializes as JSON. (MySQL and SQLite were already correct, having no
  Postgres-style array type.)

## [0.11.0] — 2026-08-02

### Added

- **`--schema-file` now reads MySQL and SQLite DDL, not just Postgres.** The
  offline front-end used to parse only Postgres DDL (`--dialect` chose the output
  flavor but the input was always Postgres). `--dialect` is now the *engine*: it
  selects both the DDL grammar to parse and the SQL flavor to emit, so a MySQL
  schema in gives MySQL seed SQL out and a SQLite schema gives SQLite — matching
  the tool's "three databases, one tool" identity for the no-database path too.
  Each grammar has a hand-rolled `CREATE TABLE` / `ALTER TABLE … ADD CONSTRAINT`
  / `CREATE [UNIQUE] INDEX` parser that reuses that engine's live introspector,
  so an offline column's category matches a connected one's: MySQL reads
  backtick identifiers, `AUTO_INCREMENT`, inline `ENUM(...)`, `tinyint(1)`
  booleans, `DECIMAL(p,s)`, `USE <db>`, and table options; SQLite reads
  `AUTOINCREMENT`, the `INTEGER PRIMARY KEY` rowid alias, bracket/quoted
  identifiers, declared-type affinity, and the `CHECK (x IN (...))` enum idiom.
  Statements a grammar can't model (triggers, views, `SET`, extension types, …)
  are skipped rather than aborting the file, exactly as on the Postgres path.
- **`--schema-dialect <name>`** overrides the input DDL grammar alone (it
  defaults to `--dialect`), for the rarer case of translating one engine's
  schema into another's seed SQL — e.g. `--schema-dialect postgres --dialect
  mysql` reads Postgres DDL and writes MySQL.

## [0.10.0] — 2026-08-02

### Added

- **Generate from a schema file — no database required.** The new
  `--schema-file <path>` flag reads a Postgres `.sql`/DDL file (a migration or a
  `pg_dump --schema-only` dump) and builds the same internal model introspection
  would, then writes generated SQL with `-o`/`--print` (or previews with
  `--dry-run`). Until now every run needed a live connection to introspect; you
  can now seed in CI or before the database exists. It parses `CREATE TABLE`,
  `CREATE TYPE … AS ENUM`, and `ALTER TABLE … ADD CONSTRAINT`, honoring `NOT
  NULL`, `DEFAULT`, `SERIAL`/identity and generated columns, `varchar(n)` /
  `numeric(p,s)`, primary/unique/foreign keys, and the CHECK shapes the live
  parser already reads (numeric ranges, `IN (...)`, `BETWEEN`, `char_length`).
  `--dialect postgres|mysql|sqlite` (default `postgres`) selects the emitted SQL
  flavor. Statements it can't model (`CREATE DOMAIN`, extension types, `SET`,
  `COMMENT`, …) are skipped rather than aborting the file, and a required column
  left of an unsynthesizable type is reported up front — exactly as on a live
  run. The live-only modes (`--append`, `--subset`, `--to`, `--truncate`) are
  rejected with a clear message since they inherently need a database.

## [0.9.0] — 2026-08-01

### Added

- **`money`, `interval`, `macaddr`/`macaddr8`, and `xml` columns now generate
  real values.** In 0.8.1 these types stopped *crashing* the run — a `NOT NULL`
  one with no default still hard-stopped it, telling you to pass `--column`.
  They're now first-class: `money` gets a plausible amount, `interval` a random
  day-plus-time span, `macaddr` a six-octet hardware address (widened to
  `macaddr8` when the column calls for it), and `xml` a well-formed record
  element. Each emits a textual literal Postgres coerces to the column type, so
  it flows through both the multi-row-`INSERT` and streaming-`COPY` paths
  unchanged and needs no `--column` override. Types that genuinely have no safe
  default literal — `tsvector`, `bit`/`varbit`, PostGIS `geometry`, and other
  extension types — stay `unsupported` and are handled exactly as before (NULL a
  nullable column, skip a defaulted one, flag a required one up front). Output
  for every schema without one of these four column types is byte-identical.

## [0.8.1] — 2026-07-30

### Fixed

- **Unsupported column types no longer crash the whole run.** A type the
  generator doesn't recognize (`money`, `interval`, `tsvector`, PostGIS
  `geometry`, `macaddr`, `bit`, `xml`, spatial types, …) was silently treated as
  `text` and filled with lorem words the `INSERT` rejects — rolling back the
  entire transaction to zero rows with a raw database error. Such types are now
  categorized `unsupported` and handled safely per column: a nullable one gets
  `NULL`, one with a DB default is left out of the `INSERT` so the database fills
  it, and a `--column` override is honored as before. A `NOT NULL` column with no
  default, override, or foreign key to draw from is reported **up front** — with
  the exact `--column` flag to fix it — instead of failing mid-transaction.
  Applies to Postgres and MySQL; SQLite is dynamically typed and was unaffected.

## [0.8.0] — 2026-07-30

### Added

- **Weighted value distributions.** The `--distribution` flag — until now a
  foreign-key-only knob for parent fan-out — also shapes a *categorical column's
  own values*. `--distribution orders.status=weighted:paid=0.9,refunded=0.1`
  gives explicit relative weights (they need not sum to 1), so 90% of orders come
  out `paid`; `--distribution users.plan=zipf` applies a power-law over the
  column's inferred label set (an enum's values, a `CHECK ... IN (...)` set, or a
  `--column values:` list) in declared order, so the first label dominates and
  the rest thin out. This replaces the dead-even split a uniform draw gives —
  `GROUP BY status`, "mostly-active" cohorts, and top-N-by-category queries now
  behave like production. A column is either a foreign key (fan-out) or a value
  column (label spread), so the same flag reads naturally in both roles; a
  `weighted:` spec on a foreign key degrades to uniform (parents have no labels).
  The distribution machinery is shared with the FK path, and a value
  distribution only reshapes columns you opt in — every other column's seeded
  output is byte-identical to before.

## [0.7.0] — 2026-07-30

### Added

- **City coherence.** A row's `city` now sits inside its own `state`, completing
  the address block started in 0.6.0. When a table has a `state` alongside a
  `city` (and/or a `zip`), the city is drawn from a curated set of real cities in
  that state — so a Texas row gets Houston or Austin, never San Francisco — with
  `country` still reading `United States`. Address coherence now triggers on a
  `state` plus *either* a `zip` or a `city`, so a `city`/`state` pair with no zip
  column coheres too. `billing_*` and `shipping_*` blocks stay independent, pinned
  columns still anchor their group, and Faker's own (state-unaware) city data is
  the fallback for the rare uncovered territory. This changes seeded output only
  for schemas with a city (or newly a zip-less state) column; every other schema's
  output is byte-identical to before.
- **MySQL integration test + CI.** A live MySQL end-to-end test (opt-in via
  `MYSQL_URL`) now exercises the full introspect → generate → insert pipeline and
  verifies referential integrity, uniqueness, and the MySQL-specific column shapes
  (`AUTO_INCREMENT`, `ENUM`, `tinyint(1)` booleans, `JSON`, `CHECK`). CI spins up a
  `mysql:8` service and runs it alongside the existing Postgres integration suite,
  so MySQL is no longer covered only by off-database unit tests.

## [0.6.0] — 2026-07-29

### Added

- **Intra-row value coherence.** A row's name and address fields now agree with
  each other instead of being drawn independently. When a table has both a
  `first_name` and a `last_name`, its `full_name`/`display_name`, `email`, and
  `username` are derived from that same name (so the email actually belongs to
  the person), and a `gender`/`sex` column biases the first name. When a table
  has both a `state` and a `zip`, the zip is a real postal code inside that state
  and a `country` column reads `United States` — no more California zip codes in
  Texas rows. Columns are grouped by name prefix, so `billing_*` and `shipping_*`
  (or `contact_*`) blocks stay independent. A column pinned with `--column` still
  anchors the rest of its group (a fixed `first_name` drives the derived email),
  and foreign-key, partition-key, and intentionally-null columns are left
  untouched. State values are emitted as their two-letter abbreviation (the form
  that pairs with a zip). This changes seeded output for schemas with these
  columns. Coherence draws come from a dedicated US locale, so every other
  column's seeded output is byte-identical to before.

## [0.5.0] — 2026-07-29

### Added

- **Temporal coherence.** Generated date/timestamp columns are now causal
  instead of independent. A row's activity/expiry columns (`updated_at`,
  `last_login`, `last_seen`, `modified_at`, `deleted_at`, `expires_at`) never
  precede its creation column (`created_at`, `inserted_at`, `registered_at`,
  `first_seen`), and a child row's creation time is never earlier than the
  creation time of any parent it references by foreign key — so `orders.created_at`
  always lands after the `users.created_at` of its user. Creation timestamps are
  drawn inside a window controlled by the new `--since` / `--until` flags (ISO
  dates; `until` defaults to the seeded reference date `2025-01-01`, or now for an
  unseeded run, and `since` defaults to two years earlier). Expiry/deletion
  columns may run past `until`, since those legitimately point at the future.
  Works in append mode too: appended children reference the real creation times
  of the existing parents they attach to. A column pinned with `--column` (or a
  partition-key column) is left untouched. This changes seeded output for schemas
  with date/timestamp columns.

## [0.4.0] — 2026-07-29

### Added

- `--append` grows a database that **already holds data** instead of generating
  from scratch. Only the tables named via `--rows` get new rows; every foreign
  key that points at a table you are *not* growing is filled from rows already in
  the database (a sample of up to 100k existing parents), so new children
  reference real existing parents. Synthetic integer PKs continue past the
  current `MAX(id)` rather than restarting at 1, so new rows never collide with
  existing ones — and on Postgres the serial/identity sequence is reset to the
  new max afterward, so later app inserts stay clean. Works with `--dry-run`
  (existing rows are read to build the preview, nothing is written) and with
  `--out`/`--print`. Rejected together with `--subset` or `--truncate`.

## [0.3.0] — 2026-07-28

### Added

- `--column` (`-C`) exposes per-column generator overrides on the CLI — no
  config file needed. A bare value is a faker path
  (`--column users.email=internet.email`), `value:<x>` pins a constant
  (`--column tier=value:gold`), and `values:<a,b,c>` picks uniformly from a list
  (`--column status=values:paid,shipped`). `value:`/`values:` tokens are
  JSON-coerced, so `value:30` is a number and `value:true` a boolean. Repeatable,
  and merged with (overriding) any `columns` entries from a config file — the
  same relationship `--rows`/`--distribution` already have with the config file.

### Fixed

- Removed stray literal control-character bytes (NUL `0x00` and SOH `0x01`) from
  `src/generate.ts`, `src/subset.ts`, and `test/subset.test.ts` — null-value
  sentinels and uniqueness-key separators written as raw control characters. They
  are now the equivalent `"\u0000"` / `"\u0001"` escapes, byte-identical at
  runtime, so the files are plain text (`grep`/`rg` no longer skip them and
  `git`/`file` no longer treat them as binary). No behavior change.

## [0.2.0]

### Added

- `--dry-run` now works with `--subset`. Previously it errored out; it now reads
  the source, closes over the foreign-key graph, and prints the exact per-table
  counts plus a few of the actual anonymized sample rows — all without writing to
  the target (or the source).

## [0.1.0]

### Added

- `--dry-run` previews a run without writing: it prints the table order,
  per-table row counts, the grand total, and a few seeded sample rows per table
  so you can sanity-check the plan before pointing the tool at a real database.
- Name-based value inference now covers **numeric** columns. Columns like `age`,
  `birth_year`, `quantity`, `rating`, `score`, `discount_percent`, `count`, and
  money columns (`price`, `amount`, `total`, …) get realistic ranges instead of
  the generic `0..1,000,000` fallback. Money columns honor the column's numeric
  scale; integer-typed money columns round to whole numbers.
- `npm run benchmark` — a throughput harness that generates and inserts a large
  row set across the demo schema into a throwaway SQLite database and reports
  rows/sec. Pass `--scale <n>` to multiply the workload.

## [0.0.2]

### Fixed

- CLI help text now mentions SQLite alongside Postgres and MySQL.

### Added

- `LICENSE` (MIT) and package metadata for npm/GitHub discoverability.

## [0.0.1]

- Initial release: schema-aware, referentially-correct synthetic data generation
  for Postgres, MySQL, and SQLite; subset + anonymize mode; skewed FK fan-out
  distributions; streaming inserts.
