/** Tests for column value-generator inference (name heuristics, type, overrides). */

import assert from "node:assert/strict";
import { test } from "node:test";
import { Faker, en } from "@faker-js/faker";
import { inferGenerator, partitionKeyGenerator } from "../src/infer.js";
import type { ColumnCheck, PartitionInfo } from "../src/types.js";
import { col, table } from "./helpers.js";

/** A fresh, seeded Faker so any randomness in assertions is stable. */
function faker(): Faker {
  const f = new Faker({ locale: [en] });
  f.seed(1);
  return f;
}

/** Infer + invoke a generator for a standalone column. */
function gen(c: ReturnType<typeof col>, overrides = {}): unknown {
  const t = table("t", { columns: [c] });
  return inferGenerator(t, c, overrides)(faker());
}

/** Infer + invoke a generator honoring a distilled CHECK. */
function genChecked(c: ReturnType<typeof col>, check: ColumnCheck): unknown {
  const t = table("t", { columns: [c] });
  return inferGenerator(t, c, {}, check)(faker());
}

test("email column produces an email address", () => {
  const v = gen(col("email"));
  assert.equal(typeof v, "string");
  assert.match(v as string, /@/);
});

test("first_name column produces a non-empty string", () => {
  const v = gen(col("first_name"));
  assert.equal(typeof v, "string");
  assert.ok((v as string).length > 0);
});

test("camelCase names are tokenized (shippingCity -> city)", () => {
  const v = gen(col("shippingCity"));
  assert.equal(typeof v, "string");
  assert.ok((v as string).length > 0);
});

test("enum column always draws from its labels, ignoring the name", () => {
  const labels = ["draft", "sent", "paid"];
  // Named "email" to prove enum handling wins over name heuristics.
  const c = col("email", {
    udtName: "order_status",
    dataType: "enum",
    enumValues: labels,
  });
  for (let i = 0; i < 20; i++) {
    assert.ok(labels.includes(gen(c) as string));
  }
});

test("MySQL SET column yields a comma-joined subset of its members", () => {
  const members = ["admin", "member", "guest"];
  const c = col("roles", {
    udtName: "set",
    dataType: "enum",
    enumValues: members,
  });
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, {});
  let sawEmpty = false;
  let sawMulti = false;
  for (let seed = 0; seed < 100; seed++) {
    const f = new Faker({ locale: [en] });
    f.seed(seed);
    const v = g(f) as string;
    assert.equal(typeof v, "string");
    const parts = v === "" ? [] : v.split(",");
    // Every token is a declared member, with no duplicates.
    assert.deepEqual(parts, [...new Set(parts)]);
    for (const p of parts) assert.ok(members.includes(p), `bad member: ${p}`);
    if (parts.length === 0) sawEmpty = true;
    if (parts.length > 1) sawMulti = true;
  }
  // The subset generator must actually exercise empty and multi-member cases,
  // which single-member ENUM handling never would.
  assert.ok(sawEmpty, "expected at least one empty SET value");
  assert.ok(sawMulti, "expected at least one multi-member SET value");
});

test("name heuristic is skipped when the column type is incompatible", () => {
  // "phone" would yield a string, but an integer column must get a number.
  const v = gen(col("phone", { udtName: "int4" }));
  assert.equal(typeof v, "number");
});

test("boolean column yields a boolean", () => {
  const v = gen(col("is_active", { udtName: "bool" }));
  assert.equal(typeof v, "boolean");
});

test("uuid column yields a uuid string", () => {
  const v = gen(col("token", { udtName: "uuid" }));
  assert.match(v as string, /^[0-9a-f-]{36}$/i);
});

test("ssn column yields a formatted social security number", () => {
  const v = gen(col("ssn")) as string;
  assert.match(v, /^\d{3}-\d{2}-\d{4}$/);
});

test("routing_number column yields digits", () => {
  const v = gen(col("routing_number")) as string;
  assert.match(v, /^\d+$/);
});

test("PII name generator is skipped when the column type is incompatible", () => {
  // An integer column named "ssn" must get a number, not a formatted string.
  const v = gen(col("ssn", { udtName: "int4" }));
  assert.equal(typeof v, "number");
});

test("money column yields a numeric string", () => {
  const v = gen(col("balance", { udtName: "money" })) as string;
  assert.equal(typeof v, "string");
  assert.match(v, /^\d+\.\d{2}$/);
});

test("interval column yields a parseable interval literal", () => {
  const v = gen(col("duration", { udtName: "interval" })) as string;
  assert.match(v, /^\d+ days \d{2}:\d{2}:\d{2}$/);
});

test("macaddr column yields six colon-separated octets", () => {
  const v = gen(col("hw_addr", { udtName: "macaddr" })) as string;
  assert.match(v, /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i);
});

test("xml column yields a well-formed record element", () => {
  const v = gen(col("payload", { udtName: "xml" })) as string;
  assert.match(
    v,
    /^<record><id>[0-9a-f-]{36}<\/id><value>[a-z]+<\/value><\/record>$/i,
  );
});

test("geometry/geography column yields a WKT POINT in lon/lat range", () => {
  for (const udtName of ["geometry", "geography"]) {
    const v = gen(col("loc", { udtName })) as string;
    const m = v.match(/^POINT\((-?[\d.]+) (-?[\d.]+)\)$/);
    assert.ok(m, `not a WKT point: ${v}`);
    const [lon, lat] = [Number(m![1]), Number(m![2])];
    assert.ok(lon >= -180 && lon <= 180, `lon out of range: ${lon}`);
    assert.ok(lat >= -90 && lat <= 90, `lat out of range: ${lat}`);
  }
});

test("sql_variant column (dataType text) yields a non-empty string", () => {
  const v = gen(col("payload", { udtName: "sql_variant", dataType: "text" }));
  assert.equal(typeof v, "string");
  assert.ok((v as string).length > 0);
});

test("hierarchyid column yields a valid path string", () => {
  const c = col("node", { udtName: "hierarchyid", dataType: "hierarchyid" });
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, {});
  const f = faker();
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const v = g(f) as string;
    assert.match(v, /^\/(\d+\/)*$/, `not a hierarchyid path: ${v}`);
    seen.add(v);
  }
  // Root path is reachable, and the domain is wide enough to produce many values.
  assert.ok(seen.has("/") || seen.size > 1);
  assert.ok(seen.size > 50, `too few distinct paths: ${seen.size}`);
});

test("varyGeoShapes geometry column produces more than one WKT shape", () => {
  const c = col("geom", {
    udtName: "geometry",
    dataType: "geo",
    varyGeoShapes: true,
  });
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, {});
  const f = faker();
  const kinds = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const v = g(f) as string;
    kinds.add((v.match(/^[A-Z]+/) ?? [""])[0]);
  }
  assert.ok(kinds.size > 1, `expected varied shapes, got: ${[...kinds]}`);
});

test("varyGeoShapes geography column never yields a polygon", () => {
  const c = col("place", {
    udtName: "geography",
    dataType: "geo",
    varyGeoShapes: true,
  });
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, {});
  const f = faker();
  for (let i = 0; i < 300; i++) {
    const v = g(f) as string;
    assert.doesNotMatch(v, /POLYGON/, `geography polygon generated: ${v}`);
    assert.match(v, /^(POINT|LINESTRING|MULTIPOINT|MULTILINESTRING)\(/);
  }
});

test("pg_lsn column yields two hex halves joined by a slash", () => {
  const v = gen(col("wal_pos", { udtName: "pg_lsn" })) as string;
  assert.match(v, /^[0-9A-F]{8}\/[0-9A-F]{8}$/);
});

test("txid_snapshot column yields xmin:xmax: with xmin <= xmax", () => {
  for (const udtName of ["txid_snapshot", "pg_snapshot"]) {
    const v = gen(col("snap", { udtName })) as string;
    const m = v.match(/^(\d+):(\d+):$/);
    assert.ok(m, `not a snapshot literal: ${v}`);
    assert.ok(Number(m![1]) <= Number(m![2]), `xmin > xmax: ${v}`);
  }
});

test("decimal respects numeric scale", () => {
  const c = col("ratio", { udtName: "numeric", numericScale: 3 });
  const v = gen(c) as number;
  assert.equal(typeof v, "number");
  const decimals = (String(v).split(".")[1] ?? "").length;
  assert.ok(decimals <= 3, `expected <=3 decimals, got ${v}`);
});

test("varchar(n) length limit truncates generic text output", () => {
  const c = col("code", { udtName: "varchar", maxLength: 4 });
  // "code" matches no name rule, so it falls back to the length-aware text gen.
  for (let i = 0; i < 20; i++) {
    const v = inferGenerator(
      table("t", { columns: [c] }),
      c,
    )(faker()) as string;
    assert.ok(v.length <= 4, `"${v}" exceeds max length 4`);
  }
});

test("array column yields an array", () => {
  const v = gen(col("tags", { udtName: "_text" }));
  assert.ok(Array.isArray(v));
});

test("enum array draws every element from the enum labels", () => {
  const labels = ["happy", "sad", "meh"];
  const c = col("moods", {
    udtName: "_mood",
    dataType: "array",
    elementType: { udtName: "mood", dataType: "enum", enumValues: labels },
  });
  for (let i = 0; i < 20; i++) {
    const v = gen(c) as string[];
    assert.ok(Array.isArray(v));
    for (const el of v)
      assert.ok(labels.includes(el), `unexpected enum element ${el}`);
  }
});

test("composite column yields a parenthesized record literal", () => {
  const c = col("home", {
    udtName: "addr",
    dataType: "composite",
    compositeFields: [
      { name: "line1", udtName: "text", dataType: "text", enumValues: null },
      { name: "num", udtName: "int4", dataType: "integer", enumValues: null },
    ],
  });
  const v = gen(c) as string;
  assert.equal(typeof v, "string");
  assert.match(v, /^\(.*\)$/);
  // Two comma-separated top-level fields.
  assert.match(v, /^\("[^"]*",\d+\)$/);
});

test("range column yields a [lower,upper) literal with lower < upper", () => {
  const c = col("span", {
    udtName: "int4range",
    dataType: "range",
    rangeSubtype: { udtName: "int4", dataType: "integer", enumValues: null },
  });
  const v = gen(c) as string;
  const m = v.match(/^\[(\d+),(\d+)\)$/);
  assert.ok(m, `unexpected range literal ${v}`);
  assert.ok(Number(m![1]) < Number(m![2]));
});

test("a regex CHECK generates a matching string (zip domain)", () => {
  const c = col("zip", { udtName: "text" });
  for (let i = 0; i < 20; i++) {
    const t = table("t", { columns: [c] });
    const v = inferGenerator(
      t,
      c,
      {},
      { pattern: "^[0-9]{5}$" },
    )(faker()) as string;
    assert.match(v, /^[0-9]{5}$/, `"${v}" does not match the pattern`);
  }
});

test("an unsupported regex CHECK falls back without throwing", () => {
  // Back-references aren't supported by the sampler; it must not crash.
  const c = col("weird", { udtName: "text" });
  const v = genChecked(c, { pattern: "^(a)\\1$" });
  assert.equal(typeof v, "string");
});

test("RANGE partition key stays inside a covered interval", () => {
  const c = col("at", { udtName: "timestamptz", dataType: "timestamp" });
  const part: PartitionInfo = {
    strategy: "range",
    keyColumns: ["at"],
    hasDefault: false,
    ranges: [{ from: "2024-01-01", to: "2025-01-01" }],
  };
  const g = partitionKeyGenerator(c, part)!;
  assert.ok(g, "expected a partition-key generator");
  for (let i = 0; i < 20; i++) {
    const d = g(faker()) as Date;
    assert.ok(d instanceof Date);
    assert.ok(
      d >= new Date("2024-01-01") && d < new Date("2025-01-01"),
      `${d.toISOString()} out of range`,
    );
  }
});

test("LIST partition key draws only from accepted values", () => {
  const c = col("status", { udtName: "text" });
  const part: PartitionInfo = {
    strategy: "list",
    keyColumns: ["status"],
    hasDefault: false,
    list: ["open", "closed", "pending"],
  };
  const g = partitionKeyGenerator(c, part)!;
  for (let i = 0; i < 20; i++) {
    assert.ok(["open", "closed", "pending"].includes(g(faker()) as string));
  }
});

test("partition key generator is skipped when a DEFAULT partition exists", () => {
  const c = col("at", { udtName: "timestamptz", dataType: "timestamp" });
  const part: PartitionInfo = {
    strategy: "range",
    keyColumns: ["at"],
    hasDefault: true,
    ranges: [],
  };
  assert.equal(partitionKeyGenerator(c, part), null);
});

test("string override resolves a faker path", () => {
  const v = gen(col("whatever"), { whatever: "internet.email" });
  assert.match(v as string, /@/);
});

test("{ faker } override resolves a faker path", () => {
  const v = gen(col("whatever"), { whatever: { faker: "person.firstName" } });
  assert.equal(typeof v, "string");
});

test("{ value } override returns the fixed value", () => {
  assert.equal(gen(col("whatever"), { whatever: { value: 42 } }), 42);
});

test("{ values } override picks from the list", () => {
  const v = gen(col("whatever"), { whatever: { values: ["x", "y", "z"] } });
  assert.ok(["x", "y", "z"].includes(v as string));
});

test("qualified table.column override beats a bare column override", () => {
  const c = col("email");
  const t = table("users", { columns: [c] });
  const v = inferGenerator(t, c, {
    email: { value: "bare" },
    "users.email": { value: "qualified" },
  })(faker());
  assert.equal(v, "qualified");
});

test("{ pattern } override produces strings matching the regex", () => {
  const c = col("code");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { code: { pattern: "ORD-[0-9]{6}" } });
  const f = faker();
  for (let i = 0; i < 20; i++) {
    assert.match(g(f) as string, /^ORD-[0-9]{6}$/);
  }
});

test("{ pattern } override supports alternation and character classes", () => {
  const c = col("sku");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { sku: { pattern: "(A|B)[a-c]{2}" } });
  const f = faker();
  for (let i = 0; i < 20; i++) {
    assert.match(g(f) as string, /^(A|B)[a-c]{2}$/);
  }
});

test("{ pattern } override throws on an unsupported pattern", () => {
  const c = col("code");
  const t = table("t", { columns: [c] });
  assert.throws(
    () => inferGenerator(t, c, { code: { pattern: "(?=lookahead)x" } }),
    /Unsupported pattern override/,
  );
});

test("{ template } override interpolates literals and a {seq} counter", () => {
  const c = col("handle");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { handle: { template: "user-{seq}" } });
  const f = faker();
  assert.equal(g(f), "user-1");
  assert.equal(g(f), "user-2");
  assert.equal(g(f), "user-3");
});

test("{ template } {seq:START} honors a custom start", () => {
  const c = col("handle");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { handle: { template: "#{seq:100}" } });
  const f = faker();
  assert.equal(g(f), "#100");
  assert.equal(g(f), "#101");
});

test("{ template } resolves a dotted faker path", () => {
  const c = col("handle");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, {
    handle: { template: "<{internet.email}>" },
  });
  assert.match(g(faker()) as string, /^<.+@.+>$/);
});

test("{ template } interpolates an earlier sibling column from the row", () => {
  const c = col("slug");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { slug: { template: "{first_name}-{seq}" } });
  assert.equal(g(faker(), { first_name: "Ada" }), "Ada-1");
});

test("{ template } renders a null sibling as empty text", () => {
  const c = col("slug");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { slug: { template: "x{country}y" } });
  assert.equal(g(faker(), { country: null }), "xy");
});

test("{ template } throws when a referenced sibling is not yet available", () => {
  const c = col("slug");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { slug: { template: "{missing}" } });
  assert.throws(() => g(faker(), {}), /references column "missing"/);
});

test("{ template } doubled braces are literal", () => {
  const c = col("tpl");
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, { tpl: { template: "{{seq}}={seq}" } });
  assert.equal(g(faker()), "{seq}=1");
});

test("{ template } rejects an unterminated or empty placeholder", () => {
  const c = col("tpl");
  const t = table("t", { columns: [c] });
  assert.throws(
    () => inferGenerator(t, c, { tpl: { template: "a-{seq" } }),
    /Unterminated/,
  );
  assert.throws(
    () => inferGenerator(t, c, { tpl: { template: "a-{}" } }),
    /Empty placeholder/,
  );
});

test("invalid faker path throws when invoked", () => {
  const c = col("x");
  const g = inferGenerator(table("t", { columns: [c] }), c, {
    x: "not.a.real.path",
  });
  assert.throws(() => g(faker()), /Invalid faker path/);
});

// --- numeric name heuristics -------------------------------------------------

/** Draw N values from a column's generator to assert a whole range stays sane. */
function samples(c: ReturnType<typeof col>, n = 200): number[] {
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c);
  const f = faker();
  return Array.from({ length: n }, () => g(f) as number);
}

test("age integer column stays in a human range", () => {
  const vals = samples(col("age", { udtName: "int4" }));
  assert.ok(
    vals.every((v) => Number.isInteger(v) && v >= 0 && v <= 95),
    `out of range: ${Math.max(...vals)}`,
  );
});

test("year column produces plausible years", () => {
  const vals = samples(col("birth_year", { udtName: "int4" }));
  assert.ok(vals.every((v) => v >= 1970 && v <= 2025));
});

test("quantity column is a small positive count", () => {
  const vals = samples(col("quantity", { udtName: "int4" }));
  assert.ok(vals.every((v) => v >= 1 && v <= 100));
});

test("rating column stays within 1..5", () => {
  const vals = samples(col("rating", { udtName: "int4" }));
  assert.ok(vals.every((v) => v >= 1 && v <= 5));
});

test("discount percent stays within 0..100", () => {
  const vals = samples(col("discount_percent", { udtName: "int4" }));
  assert.ok(vals.every((v) => v >= 0 && v <= 100));
});

test("price numeric column honors scale and a realistic ceiling", () => {
  const vals = samples(col("price", { udtName: "numeric", numericScale: 2 }));
  assert.ok(vals.every((v) => v >= 0 && v <= 10_000));
  // At most 2 decimal places.
  assert.ok(vals.every((v) => Number.isInteger(Math.round(v * 100))));
});

test("integer-typed amount column rounds to a whole number", () => {
  const vals = samples(col("amount_cents", { udtName: "int4" }));
  assert.ok(vals.every((v) => Number.isInteger(v)));
});

test("numeric name rules never fire on a text column", () => {
  const v = gen(col("age", { udtName: "text" }));
  assert.equal(typeof v, "string");
});

// ---- JSON/JSONB name-driven shapes ----

/** A JSON column whose name should drive its object shape. */
function jsonVal(name: string): any {
  return gen(col(name, { udtName: "jsonb" }));
}

test("address JSON column produces a structured address object", () => {
  const v = jsonVal("shipping_address");
  assert.equal(typeof v, "object");
  for (const k of ["street", "city", "state", "zip", "country"]) {
    assert.ok(typeof v[k] === "string" && v[k].length > 0, `expected ${k}`);
  }
});

test("coordinates JSON column produces lat/lng numbers", () => {
  const v = jsonVal("geo");
  assert.equal(typeof v.lat, "number");
  assert.equal(typeof v.lng, "number");
});

test("tags JSON column produces a non-empty string array", () => {
  const v = jsonVal("tags");
  assert.ok(Array.isArray(v) && v.length > 0);
  assert.ok(v.every((t: unknown) => typeof t === "string"));
});

test("permissions JSON column draws from a role vocabulary", () => {
  const v = jsonVal("permissions");
  const allowed = ["read", "write", "create", "update", "delete", "admin"];
  assert.ok(Array.isArray(v) && v.length > 0);
  assert.ok(v.every((p: string) => allowed.includes(p)));
});

test("settings JSON column produces a preferences object", () => {
  const v = jsonVal("settings");
  assert.ok(["light", "dark", "system"].includes(v.theme));
  assert.equal(typeof v.notifications, "boolean");
});

test("unrecognized JSON column falls back to a generic attribute bag", () => {
  const v = jsonVal("payload");
  assert.equal(typeof v, "object");
  assert.ok(!Array.isArray(v));
  assert.equal(typeof v.id, "string");
});

test("JSON shape wins over text name heuristics (json 'description')", () => {
  // "description" is a text NAME_RULE, but a json column must stay an object.
  const v = jsonVal("description");
  assert.equal(typeof v, "object");
});

/** Draw `n` values from a column's inferred generator with one seeded faker. */
function draws(
  c: ReturnType<typeof col>,
  n: number,
  check?: ColumnCheck,
): number[] {
  const t = table("t", { columns: [c] });
  const g = inferGenerator(t, c, {}, check);
  const f = faker();
  return Array.from({ length: n }, () => g(f) as number);
}

test("narrow integer types stay within their range (no CHECK)", () => {
  // TINYINT max 127, SMALLINT/int2 max 32767 — the generic 1,000,000 default
  // would overflow them and the DB would reject the insert.
  for (const v of draws(
    col("n", { udtName: "tinyint", dataType: "integer" }),
    300,
  ))
    assert.ok(v >= 0 && v <= 127, `tinyint out of range: ${v}`);
  for (const v of draws(
    col("n", { udtName: "smallint", dataType: "integer" }),
    300,
  ))
    assert.ok(v >= 0 && v <= 32767, `smallint out of range: ${v}`);
  for (const v of draws(
    col("n", { udtName: "int2", dataType: "integer" }),
    300,
  ))
    assert.ok(v >= 0 && v <= 32767, `int2 out of range: ${v}`);
  // MySQL YEAR accepts 1901–2155 only.
  for (const v of draws(
    col("y", { udtName: "year", dataType: "integer" }),
    300,
  ))
    assert.ok(v >= 1901 && v <= 2155, `year out of range: ${v}`);
});

test("a CHECK bound is still clamped to the column's integer width", () => {
  // SMALLINT with an open-ended lower bound must not run past 32767.
  const c = col("n", { udtName: "smallint", dataType: "integer" });
  for (const v of draws(c, 300, { min: 30000 }))
    assert.ok(v >= 30000 && v <= 32767, `out of smallint range: ${v}`);
});

test("NUMERIC(p,s) never overflows its precision without a CHECK", () => {
  // NUMERIC(5,2) holds at most 999.99; the decimal fallback max of 100000 and
  // the price-rule max of 10000 would both overflow it.
  const priceCol = col("price", {
    udtName: "numeric",
    dataType: "decimal",
    numericPrecision: 5,
    numericScale: 2,
  });
  for (const v of draws(priceCol, 300))
    assert.ok(v >= 0 && v <= 999.99, `priced numeric overflow: ${v}`);

  const plainCol = col("rate", {
    udtName: "numeric",
    dataType: "decimal",
    numericPrecision: 4,
    numericScale: 2,
  });
  for (const v of draws(plainCol, 300))
    assert.ok(v >= 0 && v <= 99.99, `plain numeric overflow: ${v}`);
});

// --- redact mode ----------------------------------------------------------

/** Infer + invoke a generator with a redact level; `unique` marks the column. */
function genRedact(
  c: ReturnType<typeof col>,
  level: "high" | "medium" | "all",
  opts: { unique?: boolean } = {},
): unknown {
  const t = table("t", {
    columns: [c],
    uniques: opts.unique ? [[c.name]] : [],
  });
  return inferGenerator(t, c, {}, undefined, undefined, level)(faker());
}

test("redact high replaces a NOT NULL text PII column with [REDACTED]", () => {
  assert.equal(genRedact(col("ssn"), "high"), "[REDACTED]");
});

test("redact leaves a nullable PII column NULL", () => {
  assert.equal(genRedact(col("ssn", { nullable: true }), "high"), null);
});

test("redact gives a NOT NULL date PII column the Unix epoch, not a crash", () => {
  const v = genRedact(col("date_of_birth", { udtName: "date" }), "high");
  assert.ok(v instanceof Date);
  assert.equal((v as Date).getTime(), 0);
});

test("redact type-safe placeholders for non-text NOT NULL PII columns", () => {
  // Classification is by name ("ssn" = high), so the type drives the placeholder.
  assert.equal(genRedact(col("ssn", { udtName: "int4" }), "high"), 0);
  assert.equal(
    genRedact(col("ssn", { udtName: "bool", dataType: "boolean" }), "high"),
    false,
  );
  assert.equal(
    genRedact(col("ssn", { udtName: "uuid" }), "high"),
    "00000000-0000-0000-0000-000000000000",
  );
});

test("redact high spares medium/low PII; medium catches email; all catches geo", () => {
  // email is medium-risk: untouched at high, redacted at medium.
  assert.match(genRedact(col("email"), "high") as string, /@/);
  assert.equal(genRedact(col("email"), "medium"), "[REDACTED]");
  // city is low-risk (geo): only `all` redacts it.
  assert.notEqual(genRedact(col("city"), "medium"), "[REDACTED]");
  assert.equal(typeof genRedact(col("city"), "medium"), "string");
  assert.equal(genRedact(col("city"), "all"), "[REDACTED]");
});

test("redact of a unique text PII column is distinct per draw", () => {
  const c = col("ssn");
  const t = table("t", { columns: [c], uniques: [["ssn"]] });
  const f = faker();
  const g = inferGenerator(t, c, {}, undefined, undefined, "high");
  const a = g(f) as string;
  const b = g(f) as string;
  assert.match(a, /^\[REDACTED-[0-9A-Za-z]{8}\]$/);
  assert.notEqual(a, b);
});

test("an explicit override still wins over redact", () => {
  const t = table("t", { columns: [col("ssn")] });
  const g = inferGenerator(
    t,
    col("ssn"),
    { "t.ssn": { value: "kept" } },
    undefined,
    undefined,
    "high",
  );
  assert.equal(g(faker()), "kept");
});

test("redact off leaves generation unchanged (realistic SSN)", () => {
  assert.match(gen(col("ssn")) as string, /^\d{3}-\d{2}-\d{4}$/);
});
