
import fs from "node:fs";

const envText = fs.readFileSync(".env", "utf8").replace(/^\uFEFF/, "");
const env = {};

for (const line of envText.split(/\r?\n/)) {
  const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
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

const projectUrl = env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!projectUrl || !anonKey) {
  console.error("Missing Supabase URL or anon key in .env");
  process.exit(1);
}

const showIds = [
  "1513a3e0-848a-4b0a-9f91-367f9c3b3fa9",
  "904b52e3-7028-42a1-b706-c19ceb695ba6"
];

const params = new URLSearchParams({
  select: "id,tv_show_id,tmdb_id,season_number,episode_number,name,embed_url,download_url",
  tv_show_id: `in.(${showIds.join(",")})`,
  order: "tv_show_id.asc,season_number.asc,episode_number.asc"
});

const endpoint =
  `${projectUrl.replace(/\/+$/, "")}/rest/v1/episodes?${params}`;

console.log("Connecting to Supabase using the anon key...");

try {
  const response = await fetch(endpoint, {
    method: "GET",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(30000)
  });

  const body = await response.text();

  if (!response.ok) {
    console.error("Supabase returned HTTP", response.status);
    console.error(body.slice(0, 1500));
    console.error(
      "No database changes were made. If access is denied, we'll investigate permissions next."
    );
    process.exit(1);
  }

  const episodes = JSON.parse(body);

  console.log(`\nFound ${episodes.length} episode records.\n`);

  console.table(episodes.map(e => ({
    show_id: e.tv_show_id,
    episode_id: e.id,
    season: e.season_number,
    episode: e.episode_number,
    name: e.name,
    tmdb_id: e.tmdb_id,
    embed_url: e.embed_url,
    download_url: e.download_url
  })));

  fs.writeFileSync(
    "master-house-audit.json",
    JSON.stringify(episodes, null, 2),
    "utf8"
  );

  console.log("\nSaved read-only audit results to master-house-audit.json");
} catch (error) {
  console.error("Connection failed:", error.message);
}
