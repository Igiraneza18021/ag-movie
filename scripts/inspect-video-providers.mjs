
import { createClient } from "@supabase/supabase-js"
import fs from "node:fs"

try {
  process.loadEnvFile(".env")
} catch {
  // Continue if environment variables are already loaded.
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceKey) {
  console.error("Missing Supabase URL or service role key in .env")
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
})

const PAGE_SIZE = 1000

function getProvider(value) {
  if (!value || typeof value !== "string") return "MISSING"

  try {
    const url = new URL(value)

    if (!["http:", "https:"].includes(url.protocol)) {
      return "INVALID_PROTOCOL"
    }

    return url.hostname.toLowerCase().replace(/^www\./, "")
  } catch {
    return "INVALID_URL"
  }
}

async function fetchAll(table, columns) {
  const records = []

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1)

    if (error) {
      throw new Error(`${table}: ${error.message}`)
    }

    records.push(...(data || []))

    if (!data || data.length < PAGE_SIZE) break
  }

  return records
}

function analyse(records, nameField) {
  const providers = new Map()
  const issues = []

  for (const record of records) {
    const provider = getProvider(record.embed_url)

    providers.set(provider, (providers.get(provider) || 0) + 1)

    if (provider === "MISSING" ||
        provider === "INVALID_URL" ||
        provider === "INVALID_PROTOCOL") {
      issues.push({
        id: record.id,
        name: record[nameField] || "Unnamed",
        problem: provider,
      })
    }
  }

  return {
    providers: [...providers.entries()]
      .sort((a, b) => b[1] - a[1]),
    issues,
  }
}

function makeSection(title, records, result) {
  let output = `## ${title}\n\n`
  output += `Total records: ${records.length}\n\n`
  output += "| Provider | Records |\n|---|---:|\n"

  for (const [provider, count] of result.providers) {
    output += `| ${provider} | ${count} |\n`
  }

  output += "\n### URL issues\n\n"

  if (!result.issues.length) {
    output += "No missing or malformed URLs found.\n"
  } else {
    for (const issue of result.issues) {
      output += `- ${issue.name} (${issue.id}): ${issue.problem}\n`
    }
  }

  return output + "\n"
}

async function main() {
  console.log("Reading movie records...")
  const movies = await fetchAll("movies", "id,title,embed_url")

  console.log("Reading episode records...")
  const episodes = await fetchAll(
    "episodes",
    "id,name,embed_url,season_number,episode_number,tv_show_id"
  )

  const movieAnalysis = analyse(movies, "title")
  const episodeAnalysis = analyse(episodes, "name")

  let report = "# AG Movies - Video Provider Report\n\n"
  report += `Generated: ${new Date().toISOString()}\n\n`
  report += "Read-only inspection. No database records were changed.\n\n"

  report += makeSection("Movies", movies, movieAnalysis)
  report += makeSection("Episodes", episodes, episodeAnalysis)

  fs.writeFileSync("video-provider-report.md", report, "utf8")

  console.log("\nINSPECTION COMPLETE")
  console.log("Movies:", movies.length)
  console.log("Episodes:", episodes.length)
  console.log("Movie providers:", movieAnalysis.providers.length)
  console.log("Episode providers:", episodeAnalysis.providers.length)
  console.log("Movie URL issues:", movieAnalysis.issues.length)
  console.log("Episode URL issues:", episodeAnalysis.issues.length)
  console.log("\nReport saved to video-provider-report.md")
}

main().catch((error) => {
  console.error("Inspection failed:", error.message)
  process.exit(1)
})
