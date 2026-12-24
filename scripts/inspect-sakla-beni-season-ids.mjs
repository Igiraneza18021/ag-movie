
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

const ids = [
  "ef887bc2-fe5a-4dbb-acd0-b4498db2367d",
  "706cd37c-1976-4016-aead-ac1bb56fdf3e",
  "2be26373-2a99-4c88-ae4b-950b9713e258",
  "200b370b-efe9-4022-b034-eee4b8607a72",
  "533ad773-d10a-44aa-bb3c-68c9ec118ecc",
  "49e1d1a8-07b0-4fa1-9a26-530544459787"
];

const params = new URLSearchParams({
  select: "id,tv_show_id,season_id,season_number,episode_number,name,tmdb_id",
  id: `in.(${ids.join(",")})`,
  order: "season_number.asc,episode_number.asc"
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
  throw new Error(`Supabase HTTP ${response.status}: ${body.slice(0, 1000)}`);
}

const rows = JSON.parse(body);

console.log("\nSAKLA BENI — SEASON ID INSPECTION");
console.log("Read-only inspection; no database changes.\n");

for (const row of rows) {
  console.log(JSON.stringify(row, null, 2));
}

console.log(`\nRecords returned: ${rows.length}`);
console.log(`Records requested: ${ids.length}`);
