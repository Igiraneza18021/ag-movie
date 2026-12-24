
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

const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !key) {
  console.error("Missing Supabase URL or anon key.");
  process.exit(1);
}

const ids = [
  "1513a3e0-848a-4b0a-9f91-367f9c3b3fa9",
  "904b52e3-7028-42a1-b706-c19ceb695ba6"
];

const params = new URLSearchParams({
  select: "id,name,tmdb_id,first_air_date,last_air_date,number_of_seasons,number_of_episodes,status",
  id: `in.(${ids.join(",")})`,
  order: "tmdb_id.asc"
});

const endpoint =
  `${url.replace(/\/+$/, "")}/rest/v1/tv_shows?${params}`;

try {
  console.log("Reading show metadata...");

  const response = await fetch(endpoint, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(30000)
  });

  const body = await response.text();

  if (!response.ok) {
    console.error("Supabase error:", response.status);
    console.error(body.slice(0, 1500));
    process.exit(1);
  }

  const shows = JSON.parse(body);

  console.table(shows);

  fs.writeFileSync(
    "master-house-shows-audit.json",
    JSON.stringify(shows, null, 2),
    "utf8"
  );

  console.log(`\nRetrieved ${shows.length} show records.`);
  console.log("Saved master-house-shows-audit.json");
} catch (error) {
  console.error("Audit failed:", error.message);
}
