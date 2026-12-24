
import { readFile, writeFile } from "node:fs/promises"

const INPUT_FILE = process.argv[2] || "oshakur-links-audit.md"
const REPORT_FILE = "oshakur-audit-validation.md"
const MAX_EXAMPLES = 40

const stats = {
  movieEntities: 0,
  tvShowEntities: 0,
  moviePartRows: 0,
  seasonSections: 0,
  episodeRows: 0,
  unresolvedMovieIds: 0,
  unresolvedShowIds: 0,
  unresolvedSeasonNumbers: 0,
  unresolvedSeasonIds: 0,
  unresolvedEpisodeNumbers: 0,
  unresolvedEpisodeIds: 0,
  missingMovieDownloads: 0,
  missingEpisodeDownloads: 0,
  missingMovieEmbeds: 0,
  missingEpisodeEmbeds: 0,
  invalidUrls: 0,
  duplicateMovieIds: 0,
  duplicateImportIds: 0,
  duplicateEpisodes: 0,
}

const issues = []
const movieIds = new Map()
const importIds = new Map()
const episodeKeys = new Map()

function addIssue(type, message) {
  issues.push({ type, message })
}

function clean(value) {
  return String(value ?? "")
    .trim()
    .replace(/^`|`$/g, "")
    .replace(/\\([^\w\s])/g, "$1")
    .trim()
}

function cellValue(value) {
  const result = clean(value)
  const match = result.match(/\[[^\]]*\]\((https?:\/\/[^)]+)\)/i)
  return match ? clean(match[1]) : result
}

function tableCells(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map(cell => cellValue(cell))
}

function isUnresolved(value) {
  return !value || /^(LOOKUP_REQUIRED|MISSING|UNSPECIFIED)$/i.test(value)
}

function isMissingDownload(value) {
  return !value || /^(NO_DOWNLOAD_LINK_FOUND|MISSING)$/i.test(value)
}

function isMissingEmbed(value) {
  return !value || /^(MISSING|NO_EMBED_LINK_FOUND)$/i.test(value)
}

function checkUrl(value, context) {
  if (
    isUnresolved(value) ||
    isMissingDownload(value) ||
    isMissingEmbed(value)
  ) return

  try {
    const url = new URL(value)
    if (!["http:", "https:"].includes(url.protocol)) throw new Error()
  } catch {
    stats.invalidUrls++
    addIssue("Invalid URL", `${context}: ${value}`)
  }
}

function trackDuplicate(map, key, context, counterName, issueType, owner) {
  if (!key || isUnresolved(key)) return

  if (map.has(key)) {
    const previous = map.get(key)

    // Repeated source pages inside the same content entity
    // are not automatically duplicate database records.
    if (previous.owner === owner) return

    stats[counterName]++
    addIssue(issueType, `${context}; conflicts with ${previous.context}`)
  } else {
    map.set(key, { context, owner })
  }
}

function parseTable(section, expectedColumns) {
  const rows = []
  let active = false
  let headers = []

  for (const line of section.lines) {
    if (!line.trim().startsWith("|")) {
      if (active && line.trim() !== "") active = false
      continue
    }

    const cells = tableCells(line)

    if (!active) {
      const headerText = cells.join(" ").toLowerCase()

      if (expectedColumns.some(column => headerText.includes(column))) {
        headers = cells.map(header => header.toLowerCase())
        active = true
      }
      continue
    }

    if (cells.every(cell => /^:?-{2,}:?$/.test(cell))) continue

    if (cells.length < headers.length) {
      addIssue(
        "Malformed table row",
        `${section.title}: expected ${headers.length} columns, got ${cells.length}`
      )
    }

    const row = {}
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? ""
    })
    rows.push(row)
  }

  return rows
}

function field(section, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const regex = new RegExp(
    "^-\\s*" + escaped + ":\\s*`?([^`\\n]*)",
    "m"
  )
  return clean(section.text.match(regex)?.[1] ?? "")
}

function parseSections(markdown) {
  const sections = []
  let current = null

  for (const line of markdown.split(/\r?\n/)) {
    if (/^##\s+/.test(line) && !/^###\s+/.test(line)) {
      if (current) sections.push(current)

      current = {
        title: line.replace(/^##\s+/, "").trim(),
        lines: [],
        text: "",
      }
      continue
    }

    if (current) current.lines.push(line)
  }

  if (current) sections.push(current)

  for (const section of sections) {
    section.text = section.lines.join("\n")
  }

  return sections
}

function validateMovie(section) {
  stats.movieEntities++

  const realId = field(section, "real_tmdb_id")

  if (isUnresolved(realId)) {
    stats.unresolvedMovieIds++
    addIssue("Unresolved movie ID", section.title)
  } else {
    trackDuplicate(
      movieIds,
      realId,
      section.title,
      "duplicateMovieIds",
      "Duplicate movie TMDB ID",
      section.title
    )
  }

  const rows = parseTable(section, ["part_number"])

  if (!rows.length) {
    addIssue("Missing movie parts", section.title)
    return
  }

  for (const row of rows) {
    stats.moviePartRows++

    trackDuplicate(
      importIds,
      row.import_tmdb_id,
      `${section.title}, part ${row.part_number}`,
      "duplicateImportIds",
      "Duplicate movie import ID",
      section.title
    )

    if (isMissingDownload(row.download_url)) {
      stats.missingMovieDownloads++
    } else {
      checkUrl(row.download_url, `${section.title} download`)
    }

    if (isMissingEmbed(row.embed_url)) {
      stats.missingMovieEmbeds++
    } else {
      checkUrl(row.embed_url, `${section.title} embed`)
    }

    checkUrl(row.source_page_url, `${section.title} source page`)
  }
}

function validateTvShow(section) {
  stats.tvShowEntities++

  const showId = field(section, "real_tmdb_id")

  if (isUnresolved(showId)) {
    stats.unresolvedShowIds++
    addIssue("Unresolved TV show ID", section.title)
  }

  let currentSeason = "UNKNOWN"

  for (const line of section.lines) {
    const heading = line.match(/^###\s+Season\s+(.+)$/)

    if (heading) {
      stats.seasonSections++
      currentSeason = clean(heading[1])
      continue
    }

    const seasonIdMatch = line.match(/^\s+- tmdb_id:\s*`?([^`\n]*)/)

    if (seasonIdMatch && currentSeason !== "UNKNOWN") {
      if (isUnresolved(clean(seasonIdMatch[1]))) {
        stats.unresolvedSeasonIds++
      }
    }

    const seasonNumberMatch = line.match(/^\s+- season_number:\s*`?([^`\n]*)/)

    if (
      seasonNumberMatch &&
      isUnresolved(clean(seasonNumberMatch[1]))
    ) {
      stats.unresolvedSeasonNumbers++
      addIssue(
        "Unresolved season number",
        `${section.title}, season ${currentSeason}`
      )
    }
  }

  const rows = parseTable(section, ["episode_number"])

  for (const row of rows) {
    stats.episodeRows++

    const season = row.season_number
    const episode = row.episode_number
    const suffix = row.episode_suffix || ""

        if (isUnresolved(season)) {
      stats.unresolvedSeasonNumbers++
    }

    if (isUnresolved(episode)) stats.unresolvedEpisodeNumbers++
    if (isUnresolved(row.tmdb_episode_id)) stats.unresolvedEpisodeIds++

    if (!isUnresolved(episode) && !isUnresolved(season)) {
      const key = `${showId}|${season}|${episode}|${suffix}`

      trackDuplicate(
        episodeKeys,
        key,
        `${section.title}, S${season}E${episode}${suffix}`,
        "duplicateEpisodes",
        "Duplicate episode",
        section.title
      )
    }

    if (isMissingDownload(row.download_url)) {
      stats.missingEpisodeDownloads++
    } else {
      checkUrl(row.download_url, `${section.title} episode download`)
    }

    if (isMissingEmbed(row.embed_url)) {
      stats.missingEpisodeEmbeds++
    } else {
      checkUrl(row.embed_url, `${section.title} episode embed`)
    }

    checkUrl(row.source_page_url, `${section.title} episode source`)
  }
}

function createReport(sections, sourceSize) {
  const lines = [
    "# OSHAkur Audit Validation Report",
    "",
    `- Input file: ${INPUT_FILE}`,
    `- File size: ${sourceSize.toLocaleString()} bytes`,
    `- Content sections scanned: ${sections.length}`,
    `- Generated: ${new Date().toISOString()}`,
    "",
    "## Content counts",
    "",
  ]

  for (const [key, value] of Object.entries(stats)) {
    lines.push(`- ${key}: ${value}`)
  }

  const readyMovies =
    stats.movieEntities > 0 &&
    stats.unresolvedMovieIds === 0 &&
    stats.missingMovieEmbeds === 0

  const readyTv =
    stats.tvShowEntities > 0 &&
    stats.unresolvedShowIds === 0 &&
    stats.unresolvedSeasonNumbers === 0 &&
    stats.unresolvedEpisodeNumbers === 0 &&
    stats.unresolvedEpisodeIds === 0 &&
    stats.missingEpisodeEmbeds === 0

  lines.push(
    "",
    "## Assessment",
    "",
    `- Movies structurally ready for further import review: ${readyMovies ? "YES" : "NO"}`,
    `- TV structurally ready for further import review: ${readyTv ? "YES" : "NO"}`,
    "- Database compatibility: NOT VERIFIED",
    "- Database writes performed: NONE",
    "",
    "## Issues",
    ""
  )

  if (!issues.length) {
    lines.push("No structural issues detected.")
  } else {
    lines.push(`Total issues: ${issues.length}`, "")

    for (const issue of issues.slice(0, MAX_EXAMPLES)) {
      lines.push(`- **${issue.type}:** ${issue.message}`)
    }

    if (issues.length > MAX_EXAMPLES) {
      lines.push("", `... and ${issues.length - MAX_EXAMPLES} more issues.`)
    }
  }

  lines.push(
    "",
    "## Important",
    "",
    "This report checks the audit structure and link fields.",
    "It does not prove that video links are playable, TMDB matches are correct,",
    "or records satisfy the live Supabase database schema."
  )

  return lines.join("\n")
}

async function main() {
  const markdown = await readFile(INPUT_FILE, "utf8")
  const sections = parseSections(markdown)

  for (const section of sections) {
    const contentType = field(section, "content_type")

    if (contentType === "movie" || contentType === "movie_part") {
      validateMovie(section)
    } else if (contentType === "tv_show") {
      validateTvShow(section)
    }
  }

  const report = createReport(
    sections,
    Buffer.byteLength(markdown, "utf8")
  )

  await writeFile(REPORT_FILE, report, "utf8")

  console.log("\n========== OSHAKUR AUDIT VALIDATION ==========\n")
  console.log(`Sections scanned: ${sections.length}`)

  for (const [key, value] of Object.entries(stats)) {
    console.log(`${key}: ${value}`)
  }

  console.log(`\nTotal issues: ${issues.length}`)
  console.log(`Report saved to: ${REPORT_FILE}`)
  console.log("\nNo database changes were made.\n")
}

main().catch(error => {
  console.error("\nValidation failed:")
  console.error(error.message)
  process.exitCode = 1
})
