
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

async function fetchAll(table, select) {
  const results = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const params = new URLSearchParams({
      select,
      order: "id.asc"
    });

    const endpoint =
      `${baseUrl}/rest/v1/${table}?${params}`;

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

    const rows = JSON.parse(body);
    results.push(...rows);

    console.log(`${table}: retrieved ${results.length} records`);

    if (rows.length < PAGE_SIZE) break;
  }

  return results;
}

function isValidHttpUrl(value) {
  if (!value) return false;

  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function episodeLabel(e, shows) {
  const show = shows.get(e.tv_show_id);

  return {
    show: show?.name ?? "Unknown show",
    show_tmdb_id: show?.tmdb_id ?? null,
    season: e.season_number,
    episode: e.episode_number,
    name: e.name,
    episode_tmdb_id: e.tmdb_id,
    episode_id: e.id
  };
}

function groupBy(rows, getKey) {
  const groups = new Map();

  for (const row of rows) {
    const key = getKey(row);

    if (!key) continue;

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  return [...groups.values()];
}

try {
  console.log("\nStarting read-only global episode audit...\n");

  const [episodes, showRows] = await Promise.all([
    fetchAll(
      "episodes",
      "id,tv_show_id,tmdb_id,season_number,episode_number,name,embed_url,download_url"
    ),
    fetchAll(
      "tv_shows",
      "id,name,tmdb_id"
    )
  ]);

  const shows = new Map(showRows.map(s => [s.id, s]));

  const missingEmbed = episodes.filter(e => !e.embed_url);

  const missingTmdb = episodes.filter(
    e => e.tmdb_id === null || e.tmdb_id === 0
  );

  const identicalLinks = episodes.filter(
    e => e.embed_url &&
      e.download_url &&
      e.embed_url.trim() === e.download_url.trim()
  );

  const invalidEmbed = episodes.filter(
    e => e.embed_url && !isValidHttpUrl(e.embed_url)
  );

  const duplicateEmbedGroups = groupBy(
    episodes,
    e => e.embed_url?.trim()
  ).filter(group => group.length > 1);

  const crossShowDuplicates = duplicateEmbedGroups.filter(
    group => new Set(group.map(e => e.tv_show_id)).size > 1
  );

  const duplicateEpisodeGroups = groupBy(
    episodes,
    e => {
      if (
        !e.tv_show_id ||
        e.season_number === null ||
        e.episode_number === null
      ) return null;

      return `${e.tv_show_id}|${e.season_number}|${e.episode_number}`;
    }
  ).filter(group => group.length > 1);

  const duplicateReports = duplicateEmbedGroups.map((group, index) => ({
    reference: `SHARED_URL_${index + 1}`,
    different_shows:
      new Set(group.map(e => e.tv_show_id)).size > 1,
    records: group.map(e => episodeLabel(e, shows))
  }));

  const report = {
    generated_at: new Date().toISOString(),
    totals: {
      episodes: episodes.length,
      shows: showRows.length,
      missing_embed: missingEmbed.length,
      missing_tmdb_id: missingTmdb.length,
      identical_embed_download: identicalLinks.length,
      invalid_embed_url: invalidEmbed.length,
      duplicate_embed_groups: duplicateEmbedGroups.length,
      cross_show_duplicate_groups: crossShowDuplicates.length,
      duplicate_episode_number_groups: duplicateEpisodeGroups.length
    },
    missing_embed: missingEmbed.map(e => episodeLabel(e, shows)),
    missing_tmdb_id: missingTmdb.map(e => episodeLabel(e, shows)),
    identical_embed_download: identicalLinks.map(e => episodeLabel(e, shows)),
    invalid_embed_url: invalidEmbed.map(e => episodeLabel(e, shows)),
    duplicate_embed_groups: duplicateReports,
    duplicate_episode_number_groups: duplicateEpisodeGroups.map(
      group => group.map(e => episodeLabel(e, shows))
    )
  };

  fs.writeFileSync(
    "global-episode-audit.json",
    JSON.stringify(report, null, 2),
    "utf8"
  );

  console.log("\n========== GLOBAL AUDIT SUMMARY ==========\n");
  console.table(report.totals);

  console.log("\nCROSS-SHOW SHARED URL GROUPS:\n");

  console.log(
    JSON.stringify(
      duplicateReports.filter(g => g.different_shows),
      null,
      2
    )
  );

  console.log("\nSaved report: global-episode-audit.json");
  console.log("No database records were modified.");

} catch (error) {
  console.error("\nAUDIT FAILED:", error.message);
  process.exit(1);
}
