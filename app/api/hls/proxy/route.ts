import { NextRequest, NextResponse } from "next/server"

export const dynamic = "force-dynamic"

function isBlockedUrl(value: string) {
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase()

    return (
      !["http:", "https:"].includes(url.protocol) ||
      hostname === "localhost" ||
      hostname === "0.0.0.0" ||
      hostname === "::1" ||
      hostname.startsWith("127.") ||
      hostname.startsWith("10.") ||
      hostname.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname) ||
      hostname.startsWith("169.254.")
    )
  } catch {
    return true
  }
}

function proxiedUrl(url: string, referer: string) {
  const params = new URLSearchParams({ url })
  if (referer) {
    params.set("referer", referer)
  }
  return `/api/hls/proxy?${params.toString()}`
}

function rewriteUriAttributes(line: string, baseUrl: string, referer: string) {
  return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
    try {
      const absoluteUrl = new URL(uri, baseUrl).toString()
      return `URI="${proxiedUrl(absoluteUrl, referer)}"`
    } catch {
      return `URI="${uri}"`
    }
  })
}

function rewritePlaylist(playlist: string, baseUrl: string, referer: string) {
  return playlist
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed) return line
      if (trimmed.startsWith("#")) {
        return rewriteUriAttributes(line, baseUrl, referer)
      }

      try {
        const absoluteUrl = new URL(trimmed, baseUrl).toString()
        return proxiedUrl(absoluteUrl, referer)
      } catch {
        return line
      }
    })
    .join("\n")
}

export async function GET(request: NextRequest) {
  try {
    const sourceUrl = request.nextUrl.searchParams.get("url") ?? ""
    const referer = request.nextUrl.searchParams.get("referer") ?? sourceUrl

    if (!sourceUrl || isBlockedUrl(sourceUrl)) {
      return NextResponse.json({ error: "A valid public HLS URL is required." }, { status: 400 })
    }

    const source = new URL(sourceUrl)
    const headers: Record<string, string> = {
      Accept: "*/*",
      "User-Agent": request.headers.get("user-agent") || "Mozilla/5.0",
    }

    if (referer) {
      headers.Referer = referer
    }

    const sourceLooksLikePlaylist = /\.m3u8$/i.test(source.pathname)
    const range = request.headers.get("range")
    if (range && !sourceLooksLikePlaylist) {
      headers.Range = range
    }

    const upstream = await fetch(sourceUrl, {
      headers,
      cache: "no-store",
      redirect: "follow",
    })

    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json(
        { error: `HLS source returned ${upstream.status}.` },
        { status: upstream.status },
      )
    }

    const finalUrl = upstream.url || sourceUrl
    const contentType = upstream.headers.get("content-type") ?? ""
    const isPlaylist =
      contentType.toLowerCase().includes("mpegurl") ||
      /\.m3u8$/i.test(new URL(finalUrl).pathname)

    if (isPlaylist) {
      const playlist = await upstream.text()
      return new NextResponse(rewritePlaylist(playlist, finalUrl, referer), {
        status: upstream.status,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
        },
      })
    }

    const responseHeaders = new Headers({
      "Access-Control-Allow-Origin": "*",
      "Accept-Ranges": upstream.headers.get("accept-ranges") ?? "bytes",
      "Cache-Control": "no-store",
      "Content-Type": contentType || "application/octet-stream",
    })

    const contentLength = upstream.headers.get("content-length")
    if (contentLength) {
      responseHeaders.set("Content-Length", contentLength)
    }

    const contentRange = upstream.headers.get("content-range")
    if (contentRange) {
      responseHeaders.set("Content-Range", contentRange)
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    })
  } catch (error) {
    console.error("Failed to proxy HLS request:", error)
    return NextResponse.json({ error: "Failed to proxy HLS request." }, { status: 500 })
  }
}