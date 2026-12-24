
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

const baseUrl = url.replace(/\/+$/, "");
const PAGE_SIZE = 1000;

async function fetchAll(table, filters = {}, select = "*") {
  const results = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const params = new URLSearchParams({
      select,
      order: "id.asc",
      ...filters
    });

    const endpoint = `${baseUrl}/rest/v1/${table}?${params}`;

    const response = await fetch(endpoint, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        Range: `${offset}-${offset + PAGE_SIZE - 1}`,
        Prefer: "count=exact"
      },
      signal: AbortSignal.timeout(60000)
    });

    const body = await response.text();

    if (!response.ok) {
      throw new Error(
        `${table}: HTTP ${response.status}: ${body.slice(0, 1000)}`
      );
    }

    const rows = body ? JSON.parse(body) : [];
    results.push(...rows);

    if (rows.length < PAGE_SIZE) break;
  }

  return results;
}

function compareEpisodes(a, b) {
  return (
    (a.season_number ?? 0) - (b.season_number ?? 0) ||
    (a.episode_number ?? 0) - (b.episode_number ?? 0) ||
    String(a.id).localeCompare(String(b.id))
  );
}

function getDuplicateGroups(episodes) {
  const groups = new Map();

  for (const episode of episodes) {
    const key = `${episode.season_number}|${episode.episode_number}`;

    if (
      episode.season_number === null ||
      episode.episode_number === null
    ) {
      continue;
    }

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(episode);
  }

  return [...groups.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([key, rows]) => ({
      season_episode: key,
      records: rows.map(row => ({
        id: row.id,
        tmdb_id: row.tmdb_id,
        name: row.name
      }))
    }));
}

try {
  console.log("\nStarting read-only Lost in Love metadata comparison...\n");

  const shows = await fetchAll(
    "tv_shows",
    {
      tmdb_id: "in.(108239,238711)"
    },
    "id,name,tmdb_id,first_air_date,last_air_date,number_of_seasons,number_of_episodes,status"
  );

  if (shows.length !== 2) {
    throw new Error(
      `Expected 2 parent shows, but found ${shows.length}.`
    );
  }

  const showIds = shows.map(show => show.id);

  const episodes = await fetchAll(
    "episodes",
    {
      tv_show_id: `in.(${showIds.join(",")})`
    },
    "id,tv_show_id,tmdb_id,season_number,episode_number,name"
  );

  const reports = shows.map(show => {
    const rows = episodes
      .filter(episode => episode.tv_show_id === show.id)
      .sort(compareEpisodes);

    return {
      show: {
        id: show.id,
        name: show.name,
        tmdb_id: show.tmdb_id,
        first_air_date: show.first_air_date,
        last_air_date: show.last_air_date,
        number_of_seasons: show.number_of_seasons,
        number_of_episodes: show.number_of_episodes,
        status: show.status
      },
      episode_count: rows.length,
      missing_episode_tmdb_id: rows.filter(
        row => !row.tmdb_id || row.tmdb_id === 0
      ).length,
      duplicate_episode_numbers: getDuplicateGroups(rows),
      episodes: rows
    };
  });

  const comparison = {
    generated_at: new Date().toISOString(),
    read_only: true,
    fields_checked: [
      "id",
      "tv_show_id",
      "tmdb_id",
      "season_number",
      "episode_number",
      "name"
    ],
    total_episode_records: episodes.length,
    shows: reports
  };

  const outputFile = "lost-in-love-episode-metadata-comparison.json";

  fs.writeFileSync(
    outputFile,
    JSON.stringify(comparison, null, 2),
    "utf8"
  );

  console.log("SHOW SUMMARY");

  for (const report of reports) {
    console.log("\n--------------------------------");
    console.log(`Show: ${report.show.name}`);
    console.log(`TMDB ID: ${report.show.tmdb_id}`);
    console.log(`Expected episodes: ${report.show.number_of_episodes}`);
    console.log(`Actual episode records: ${report.episode_count}`);
    console.log(
      `Missing/zero episode TMDB IDs: ${report.missing_episode_tmdb_id}`
    );
    console.log(
      `Duplicate season/episode groups: ${report.duplicate_episode_numbers.length}`
    );
  }

  console.log("\nEPISODE METADATA");

  for (const report of reports) {
    console.log(`\n### ${report.show.name} (${report.show.tmdb_id})`);

    for (const episode of report.episodes) {
      console.log(
        `S${episode.season_number}E${episode.episode_number}` +
        ` | TMDB: ${episode.tmdb_id}` +
        ` | ${episode.name ?? "(no name)"}` +
        ` | ID: ${episode.id}`
      );
    }
  }

  console.log("\nREAD-ONLY comparison completed.");
  console.log(`Local report saved: ${outputFile}`);
  console.log("No database records were changed.");
} catch (error) {
  console.error("\nComparison failed:");
  console.error(error.message);
  process.exit(1);
}
