
import fs from "node:fs";

const envText = fs.readFileSync(".env", "utf8").replace(/^\uFEFF/, "");
const env = {};

for (const line of envText.split(/\r?\n/)) {
  const match = line.match(
    /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/
  );

  if (!match) continue;

  let value = match[2].trim();

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }

  env[match[1]] = value;
}

const baseUrl = env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!baseUrl || !key) {
  throw new Error("Missing Supabase URL or anon key.");
}

const showId = "bc5cca54-e547-4bda-b2ae-976f1572ef03";

const params = new URLSearchParams({
  select: "id,season_number,episode_number,name,tmdb_id,created_at",
  tv_show_id: `eq.${showId}`,
  order: "created_at.asc"
});

const response = await fetch(
  `${baseUrl}/rest/v1/episodes?${params}`,
  {
    method: "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(60000)
  }
);

const body = await response.text();

if (!response.ok) {
  throw new Error(
    `Supabase HTTP ${response.status}: ${body.slice(0, 1000)}`
  );
}

const rows = JSON.parse(body);

console.log("\nSAKLA BENI — EPISODE CREATION ORDER");
console.log("Read-only inspection; no database changes.\n");

for (const row of rows) {
  console.log(
    `${row.created_at} | S${row.season_number}E${row.episode_number} | ${row.name} | TMDB: ${row.tmdb_id} | ${row.id}`
  );
}

console.log(`\nTotal records: ${rows.length}`);
