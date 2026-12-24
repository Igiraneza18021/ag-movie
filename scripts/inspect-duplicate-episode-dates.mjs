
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

const episodeIds = [
  "706cd37c-1976-4016-aead-ac1bb56fdf3e",
  "ef887bc2-fe5a-4dbb-acd0-b4498db2367d",
  "200b370b-efe9-4022-b034-eee4b8607a72",
  "2be26373-2a99-4c88-ae4b-950b9713e258",
  "49e1d1a8-07b0-4fa1-9a26-530544459787",
  "533ad773-d10a-44aa-bb3c-68c9ec118ecc",
  "3a1c0931-e487-4f98-87ad-f0194e5e4046"
];

const params = new URLSearchParams({
  select: "id,tv_show_id,season_number,episode_number,name,tmdb_id,created_at",
  id: `in.(${episodeIds.join(",")})`,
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
    `Supabase returned HTTP ${response.status}: ${body.slice(0, 1000)}`
  );
}

const rows = JSON.parse(body);

console.log("\nDUPLICATE EPISODE CREATION DATE INSPECTION");
console.log("Read-only request. No database changes.\n");

for (const row of rows) {
  console.log({
    id: row.id,
    tv_show_id: row.tv_show_id,
    season: row.season_number,
    episode: row.episode_number,
    name: row.name,
    tmdb_id: row.tmdb_id,
    created_at: row.created_at
  });
}

console.log(`\nRecords returned: ${rows.length}`);
console.log(`Records requested: ${episodeIds.length}`);
