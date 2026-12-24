import { NextRequest, NextResponse } from "next/server"
import { mkdir, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { main as generateAuditMain } from "../../../../scripts/generate-oshakur-links-audit.mjs"
import { main as bulkUploadMain } from "../../../../scripts/bulk-upload-oshakur.mjs"
import { createAdminSupabaseClient } from "@/lib/supabase/admin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type AuditCommandKey = "generate_audit" | "upload_dry_run" | "upload_apply"
type JobStatus = "running" | "completed" | "failed"
type JsonRecord = Record<string, unknown>
type PersistedAuditRun = {
  id: string; command_key: string; status: JobStatus; started_at: string | null; created_at: string | null;
  finished_at: string | null; log_lines: unknown; summary_json: JsonRecord | null; artifact_markdown: string | null
}
type GeneratedAudit = {
  outputFile: string; markdown: string; summary?: {
    totalSitemapUrls?: number; totalSourcePages?: number; movieGroups?: number; tvGroups?: number;
    failedPages?: number; missingDownloads?: number; [key: string]: unknown
  }
}
type UploadSummary = Record<string, unknown>
type UploadError = Error & { summary?: UploadSummary }

interface AuditJob {
  id: string; auditRunId: string; commandKey: AuditCommandKey; label: string; status: JobStatus;
  startedAt: string; endedAt: string | null; exitCode: number | null; logs: string[];
  summaryJson: JsonRecord | null; artifactMarkdown: string | null
}
interface AuditJobStore { jobs: AuditJob[] }
const MAX_JOBS = 12
const MAX_LOG_LINES = 1200
const TEMP_DIR = path.join(os.tmpdir(), "ag-movie-audit")
const COMMANDS: Record<AuditCommandKey, { label: string; description: string; requiresServiceRole?: boolean; applyMode?: boolean }> = {
  generate_audit: { label: "Generate live audit", description: "Crawl the live sitemap, enrich with TMDB, and save the durable audit artifact." },
  upload_dry_run: { label: "Preview inserts, backfills, and link replacements", description: "Generate a fresh audit, then preview missing inserts, metadata backfills, and link replacements.", applyMode: false },
  upload_apply: { label: "Apply inserts, backfills, and link replacements", description: "Generate a fresh audit, then apply missing inserts, metadata backfills, and link replacements.", requiresServiceRole: true, applyMode: true },
}
declare global { var __agMovieAuditJobStore: AuditJobStore | undefined }
function getStore(): AuditJobStore { return globalThis.__agMovieAuditJobStore ?? (globalThis.__agMovieAuditJobStore = { jobs: [] }) }
function getRuntimeAuditPath() { return path.join(TEMP_DIR, "oshakur-links-audit.md") }
function appendLog(job: AuditJob, chunk: string) {
  for (const rawLine of chunk.split(/\r?\n/)) { const line = rawLine.trimEnd(); if (line) job.logs.push(`[${new Date().toISOString()}] ${line}`) }
  if (job.logs.length > MAX_LOG_LINES) job.logs.splice(0, job.logs.length - MAX_LOG_LINES)
}
function serializeJob(job: AuditJob) { return { ...job, logCount: job.logs.length } }
function getActiveJob(store: AuditJobStore) { return store.jobs.find((job) => job.status === "running") ?? null }
async function getRuntimeAuditInfo() {
  const auditPath = getRuntimeAuditPath()
  try { const info = await stat(auditPath); return { exists: true, path: auditPath, updatedAt: info.mtime.toISOString(), sizeBytes: info.size, source: "runtime" } } catch { return null }
}
async function getPersistedJobs(): Promise<PersistedAuditRun[]> {
  try { const supabase = createAdminSupabaseClient(); const { data, error } = await supabase.from("audit_runs").select("*").order("created_at", { ascending: false }).limit(MAX_JOBS); if (error) throw error; return (data ?? []) as unknown as PersistedAuditRun[] } catch { return [] }
}
async function getAuditFileInfo() {
  const runtimeInfo = await getRuntimeAuditInfo(); if (runtimeInfo) return runtimeInfo
  const persistedJobs = await getPersistedJobs()
  const latestWithArtifact = persistedJobs.find((job) => typeof job.artifact_markdown === "string" && job.artifact_markdown.length > 0)
  if (!latestWithArtifact) return { exists: false, path: "Supabase audit_runs.artifact_markdown", updatedAt: null, sizeBytes: 0, source: "database" }
  return { exists: true, path: "Supabase audit_runs.artifact_markdown", updatedAt: latestWithArtifact.finished_at || latestWithArtifact.created_at, sizeBytes: latestWithArtifact.artifact_markdown!.length, source: "database" }
}
function mergePersistedJobs(persistedRows: PersistedAuditRun[], inMemoryJobs: AuditJob[]) {
  const byAuditRunId = new Map<string, AuditJob | ReturnType<typeof serializeJob>>()
  for (const row of persistedRows) {
    const commandKey = row.command_key as AuditCommandKey
    byAuditRunId.set(row.id, { id: row.id, auditRunId: row.id, commandKey, label: COMMANDS[commandKey]?.label || row.command_key, status: row.status, startedAt: row.started_at || row.created_at || "", endedAt: row.finished_at, exitCode: row.status === "completed" ? 0 : row.status === "failed" ? 1 : null, logs: Array.isArray(row.log_lines) ? row.log_lines.filter((line): line is string => typeof line === "string") : [], summaryJson: row.summary_json || null, artifactMarkdown: row.artifact_markdown || null })
  }
  for (const job of inMemoryJobs) byAuditRunId.set(job.auditRunId, serializeJob(job))
  return [...byAuditRunId.values()].sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()).slice(0, MAX_JOBS)
}
async function withCapturedConsole(job: AuditJob, run: () => Promise<void>) {
  const originalLog = console.log, originalError = console.error, originalWarn = console.warn
  console.log = (...args: unknown[]) => appendLog(job, args.map(String).join(" "))
  console.error = (...args: unknown[]) => appendLog(job, args.map(String).join(" "))
  console.warn = (...args: unknown[]) => appendLog(job, args.map(String).join(" "))
  try { await run() } finally { console.log = originalLog; console.error = originalError; console.warn = originalWarn }
}
async function updateAuditRun(job: AuditJob) {
  const supabase = createAdminSupabaseClient({ requireServiceRole: true })
  const payload = { status: job.status, artifact_markdown: job.artifactMarkdown, summary_json: job.summaryJson || {}, log_lines: job.logs, finished_at: job.endedAt }
  const { error } = await supabase.from("audit_runs").update(payload).eq("id", job.auditRunId)
  if (error) appendLog(job, `Failed to persist audit run update: ${error.message}`)
}
function buildCombinedSummary(commandKey: AuditCommandKey, generatedAudit: GeneratedAudit | null, uploadSummary: UploadSummary | null = null): JsonRecord {
  return { commandKey, artifact: generatedAudit ? { outputFile: generatedAudit.outputFile, totalSitemapUrls: generatedAudit.summary?.totalSitemapUrls ?? null, totalSourcePages: generatedAudit.summary?.totalSourcePages ?? null, movieGroups: generatedAudit.summary?.movieGroups ?? null, tvGroups: generatedAudit.summary?.tvGroups ?? null, failedPages: generatedAudit.summary?.failedPages ?? null, missingDownloads: generatedAudit.summary?.missingDownloads ?? null } : null, upload: uploadSummary }
}
async function runJob(job: AuditJob) {
  const command = COMMANDS[job.commandKey]
  let generatedAudit: GeneratedAudit | null = null
  let uploadSummary: UploadSummary | null = null
  await mkdir(TEMP_DIR, { recursive: true })
  appendLog(job, `Starting ${command.label}`); appendLog(job, `Runtime audit path: ${getRuntimeAuditPath()}`); appendLog(job, `Working directory: ${TEMP_DIR}`)
  try {
    await withCapturedConsole(job, async () => {
      generatedAudit = await generateAuditMain({ outputFile: getRuntimeAuditPath() }) as GeneratedAudit
      job.artifactMarkdown = generatedAudit.markdown
      if (job.commandKey === "generate_audit") { job.summaryJson = buildCombinedSummary(job.commandKey, generatedAudit); return }
      appendLog(job, "Preparing reconciliation from the freshly generated audit artifact.")
      uploadSummary = await bulkUploadMain({ auditFile: getRuntimeAuditPath(), applyMode: Boolean(command.applyMode), auditRunId: job.auditRunId, supabaseClient: createAdminSupabaseClient({ requireServiceRole: Boolean(command.applyMode) }) }) as UploadSummary
      job.summaryJson = buildCombinedSummary(job.commandKey, generatedAudit, uploadSummary)
    })
    job.status = "completed"; job.exitCode = 0; appendLog(job, "Process finished with exit code 0")
  } catch (error) {
    const typedError = error as UploadError
    const message = error instanceof Error ? error.stack || error.message : String(error)
    uploadSummary = typedError?.summary ?? uploadSummary
    appendLog(job, message); job.status = "failed"; job.exitCode = 1
    job.summaryJson = buildCombinedSummary(job.commandKey, generatedAudit, uploadSummary); appendLog(job, "Process finished with exit code 1")
  } finally { job.endedAt = new Date().toISOString(); await updateAuditRun(job) }
}
async function createPersistedRun(commandKey: AuditCommandKey) {
  const supabase = createAdminSupabaseClient({ requireServiceRole: true })
  const payload = { command_key: commandKey, status: "running", started_at: new Date().toISOString(), finished_at: null, summary_json: {}, log_lines: [] }
  const { data, error } = await supabase.from("audit_runs").insert(payload).select("id, started_at").single()
  if (error) throw error
  return data
}
async function startJob(commandKey: AuditCommandKey) {
  const command = COMMANDS[commandKey], store = getStore(), persistedRun = await createPersistedRun(commandKey)
  const job: AuditJob = { id: persistedRun.id, auditRunId: persistedRun.id, commandKey, label: command.label, status: "running", startedAt: persistedRun.started_at || new Date().toISOString(), endedAt: null, exitCode: null, logs: [], summaryJson: null, artifactMarkdown: null }
  store.jobs.unshift(job); if (store.jobs.length > MAX_JOBS) store.jobs.splice(MAX_JOBS); void runJob(job); return job
}
export async function GET() {
  const store = getStore(), activeJob = getActiveJob(store)
  const [persistedRows, auditFile] = await Promise.all([getPersistedJobs(), getAuditFileInfo()])
  return NextResponse.json({ jobs: mergePersistedJobs(persistedRows, store.jobs), activeJobId: activeJob?.auditRunId ?? null, capabilities: { serviceRoleConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()), auditFile, commands: Object.entries(COMMANDS).map(([key, value]) => ({ key, label: value.label, description: value.description, requiresServiceRole: Boolean(value.requiresServiceRole) })) } })
}
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as { commandKey?: AuditCommandKey } | null
  const commandKey = body?.commandKey
  if (!commandKey || !(commandKey in COMMANDS)) return NextResponse.json({ error: "Invalid commandKey" }, { status: 400 })
  const command = COMMANDS[commandKey]
  if (command.requiresServiceRole && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY is not configured on the server for apply mode." }, { status: 400 })
  const store = getStore(), activeJob = getActiveJob(store)
  if (activeJob) return NextResponse.json({ error: "Another audit job is already running.", activeJob: serializeJob(activeJob) }, { status: 409 })
  try { const job = await startJob(commandKey); return NextResponse.json({ success: true, job: serializeJob(job), auditRunId: job.auditRunId }) }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to start audit job." }, { status: 500 }) }
}
