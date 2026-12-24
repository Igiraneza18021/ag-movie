
import fs from "node:fs";

const INPUT_FILE = "lost-in-love-episode-metadata-comparison.json";
const OUTPUT_FILE = "lost-in-love-tmdb-verification.json";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;

  const content = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#") || !line.includes("=")) {
      continue;
    }

    const index = line.indexOf("=");
    const name = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!process.env[name]) {
      process.env[name] = value;
    }
  }
}

async function main() {
  loadEnvFile(".env");

  const token =
    process.env.TMDB_READ_ACCESS_TOKEN?.trim() ||
    process.env.TMDB_TOKEN?.trim() ||
    process.env.NEXT_PUBLIC_TMDB_TOKEN?.trim() ||
    "";

  const apiKey = process.env.TMDB_API_KEY?.trim() || "";

  if (!token && !apiKey) {
    throw new Error("TMDB credentials are missing from .env.");
  }

  if (!fs.existsSync(INPUT_FILE)) {
    throw new Error(
      `Cannot find ${INPUT_FILE}. Run the previous comparison script first.`
    );
  }

  const previousReport = JSON.parse(
    fs.readFileSync(INPUT_FILE, "utf8")
  );

  const databaseShow = previousReport.shows.find(
    item => Number(item.show.tmdb_id) === 238711
  );

  if (!databaseShow) {
    throw new Error("Could not find database show TMDB ID 238711.");
  }

  async function tmdbRequest(endpoint) {
    const url = new URL(
      `https://api.themoviedb.org/3${endpoint}`
    );

    if (!token && apiKey) {
      url.searchParams.set("api_key", apiKey);
    }

    const headers = {
      Accept: "application/json"
    };

    if (token) {
      headers.Authorization = token.startsWith("Bearer ")
        ? token
        : `Bearer ${token}`;
    }

    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(30000)
    });

    const body = await response.text();

    if (!response.ok) {
      throw new Error(
        `TMDB HTTP ${response.status} at ${url.pathname}: ${body.slice(0, 500)}`
      );
    }

    return JSON.parse(body);
  }

  console.log("\nFetching official TMDB show metadata...");

  const officialShow = await tmdbRequest("/tv/238711");

  console.log("Fetching official season 1 metadata...");

  const officialSeason = await tmdbRequest(
    "/tv/238711/season/1"
  );

  const officialEpisodes = (officialSeason.episodes || [])
    .map(episode => ({
      tmdb_id: episode.id,
      season_number: episode.season_number ?? 1,
      episode_number: episode.episode_number,
      name: episode.name ?? null,
      air_date: episode.air_date ?? null
    }))
    .sort((a, b) => a.episode_number - b.episode_number);

  const databaseEpisodes = databaseShow.episodes
    .filter(episode => Number(episode.season_number) === 1)
    .sort((a, b) => a.episode_number - b.episode_number);

  const officialByNumber = new Map(
    officialEpisodes.map(episode => [
      episode.episode_number,
      episode
    ])
  );

  const databaseGroups = new Map();

  for (const episode of databaseEpisodes) {
    const number = episode.episode_number;

    if (!databaseGroups.has(number)) {
      databaseGroups.set(number, []);
    }

    databaseGroups.get(number).push(episode);
  }

  const duplicateNumbers = [...databaseGroups.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([episodeNumber, rows]) => ({
      episode_number: episodeNumber,
      records: rows.map(row => ({
        id: row.id,
        tmdb_id: row.tmdb_id,
        name: row.name
      }))
    }));

  const databaseComparison = databaseEpisodes.map(episode => {
    const official = officialByNumber.get(
      episode.episode_number
    );

    let status = "MATCHED_BY_EPISODE_NUMBER";

    if (!official) {
      status = "NOT_FOUND_IN_OFFICIAL_SEASON";
    } else if (!episode.tmdb_id || Number(episode.tmdb_id) === 0) {
      status = "MISSING_DATABASE_TMDB_ID";
    } else if (Number(episode.tmdb_id) !== Number(official.tmdb_id)) {
      status = "TMDB_ID_MISMATCH";
    }

    return {
      database_record_id: episode.id,
      episode_number: episode.episode_number,
      database_name: episode.name,
      database_tmdb_id: episode.tmdb_id,
      official_tmdb_id: official?.tmdb_id ?? null,
      official_name: official?.name ?? null,
      official_air_date: official?.air_date ?? null,
      status
    };
  });

  const databaseNumbers = new Set(
    databaseEpisodes.map(episode => episode.episode_number)
  );

  const missingDatabaseEpisodes = officialEpisodes.filter(
    episode => !databaseNumbers.has(episode.episode_number)
  );

  const extraDatabaseNumbers = databaseEpisodes.filter(
    episode => !officialByNumber.has(episode.episode_number)
  );

  const report = {
    generated_at: new Date().toISOString(),
    read_only: true,
    source: "The Movie Database API",
    tmdb_show_id: 238711,
    official_show: {
      id: officialShow.id,
      name: officialShow.name,
      original_name: officialShow.original_name,
      first_air_date: officialShow.first_air_date,
      last_air_date: officialShow.last_air_date,
      number_of_seasons: officialShow.number_of_seasons,
      number_of_episodes: officialShow.number_of_episodes,
      status: officialShow.status
    },
    official_season: {
      season_number: officialSeason.season_number,
      name: officialSeason.name,
      episode_count: officialEpisodes.length,
      episodes: officialEpisodes
    },
    database_summary: {
      episode_records: databaseEpisodes.length,
      unique_episode_numbers: databaseNumbers.size,
      duplicate_episode_numbers: duplicateNumbers,
      missing_database_tmdb_ids: databaseEpisodes.filter(
        episode => !episode.tmdb_id || Number(episode.tmdb_id) === 0
      ).length
    },
    comparison: {
      matched_by_episode_number: databaseComparison.filter(
        item => item.status === "MATCHED_BY_EPISODE_NUMBER"
      ).length,
      missing_database_tmdb_ids: databaseComparison.filter(
        item => item.status === "MISSING_DATABASE_TMDB_ID"
      ).length,
      tmdb_id_mismatches: databaseComparison.filter(
        item => item.status === "TMDB_ID_MISMATCH"
      ).length,
      not_found_in_official_season: databaseComparison.filter(
        item => item.status === "NOT_FOUND_IN_OFFICIAL_SEASON"
      ).length,
      official_episodes_missing_from_database: missingDatabaseEpisodes.length
    },
    database_episode_comparison: databaseComparison,
    official_episodes_missing_from_database: missingDatabaseEpisodes,
    database_episodes_not_found_in_official_season: extraDatabaseNumbers
  };

  fs.writeFileSync(
    OUTPUT_FILE,
    JSON.stringify(report, null, 2),
    "utf8"
  );

  console.log("\n========== TMDB VERIFICATION ==========");
  console.log(`Official show: ${officialShow.name}`);
  console.log(`Official TMDB ID: ${officialShow.id}`);
  console.log(`Official season episodes: ${officialEpisodes.length}`);
  console.log(`Database episode records: ${databaseEpisodes.length}`);
  console.log(`Unique database episode numbers: ${databaseNumbers.size}`);
  console.log(`Duplicate episode groups: ${duplicateNumbers.length}`);
  console.log(
    `Database records with missing TMDB IDs: ${report.comparison.missing_database_tmdb_ids}`
  );
  console.log(
    `Official episodes missing from database: ${missingDatabaseEpisodes.length}`
  );
  console.log(
    `Database records not found in official season: ${extraDatabaseNumbers.length}`
  );

  console.log("\nEPISODE COMPARISON");

  for (const item of databaseComparison) {
    console.log(
      `E${item.episode_number}` +
      ` | DB TMDB: ${item.database_tmdb_id}` +
      ` | Official TMDB: ${item.official_tmdb_id ?? "NOT FOUND"}` +
      ` | ${item.status}`
    );
  }

  console.log("\nOfficial episodes missing from database:");

  if (missingDatabaseEpisodes.length === 0) {
    console.log("None");
  } else {
    for (const episode of missingDatabaseEpisodes) {
      console.log(
        `E${episode.episode_number} | ${episode.name} | TMDB ${episode.tmdb_id}`
      );
    }
  }

  console.log(`\nReport saved: ${OUTPUT_FILE}`);
  console.log("No Supabase records were changed.");
}

main().catch(error => {
  console.error("\nVerification failed:");
  console.error(error.message);
  process.exit(1);
});
