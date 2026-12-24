
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function loadEnv() {
  const envPath = path.join(process.cwd(), ".env");
  const content = fs.readFileSync(envPath, "utf8");
  const env = {};

  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([^#=\s]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;

    env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }

  return env;
}

async function main() {
  const env = loadEnv();
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    throw new Error("Missing Supabase URL or anon key in .env");
  }

  const endpoint = new URL("/rest/v1/tv_shows", supabaseUrl);

  endpoint.searchParams.set(
    "select",
    "id,name,tmdb_id,first_air_date,last_air_date,number_of_seasons,number_of_episodes,status"
  );

  endpoint.searchParams.set("tmdb_id", "in.(108239,238711)");
  endpoint.searchParams.set("order", "tmdb_id.asc");

  const response = await fetch(endpoint, {
    method: "GET",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      Accept: "application/json"
    }
  });

  if (!response.ok) {
    throw new Error(
      `Supabase request failed: HTTP ${response.status} ${response.statusText}`
    );
  }

  const shows = await response.json();

  console.log("\nLOST IN LOVE PARENT SHOW AUDIT");
  console.log("==============================");
  console.log(JSON.stringify(shows, null, 2));

  fs.writeFileSync(
    "lost-in-love-shows-audit.json",
    JSON.stringify(shows, null, 2)
  );

  console.log("\nSaved: lost-in-love-shows-audit.json");
  console.log("Operation: READ ONLY");
}

main().catch(error => {
  console.error("Audit failed:", error.message);
  process.exitCode = 1;
});
