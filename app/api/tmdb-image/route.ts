import { NextRequest, NextResponse } from "next/server"
import dns from "node:dns"

export const runtime = "nodejs"

try {
  dns.setDefaultResultOrder("ipv4first")
} catch (error) {
  console.warn("Could not set DNS result order:", error)
}

const IMAGE_TIMEOUT_MS = 15000

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)

  const path = searchParams.get("path")
  const size = searchParams.get("size") || "w500"

  if (
    !path ||
    path === "null" ||
    path === "undefined" ||
    !path.startsWith("/") ||
    path.includes("..") ||
    /[?#\\\u0000-\u001f]/.test(path)
  ) {
    return servePlaceholder()
  }

  if (!/^(original|w\d{2,4})$/.test(size)) {
    return servePlaceholder()
  }

  const imageUrl = `https://image.tmdb.org/t/p/${size}${path}`
  const controller = new AbortController()
  const timeoutId = setTimeout(() => {
    controller.abort()
  }, IMAGE_TIMEOUT_MS)

  try {
    const response = await fetch(imageUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      cache: "force-cache",
    })

    if (!response.ok) {
      console.warn(
        `TMDB image request failed: HTTP ${response.status} (${size}${path})`
      )
      return servePlaceholder()
    }

    const contentType = response.headers.get("content-type") || ""

    if (!contentType.toLowerCase().startsWith("image/")) {
      console.warn(`TMDB returned a non-image response: ${contentType}`)
      return servePlaceholder()
    }

    // Keep the timeout active while the image body downloads.
    const buffer = await response.arrayBuffer()

    if (buffer.byteLength === 0) {
      console.warn(`TMDB returned an empty image: ${size}${path}`)
      return servePlaceholder()
    }

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=43200",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error)

    console.error(
      `TMDB image proxy failed (${size}${path}):`,
      message
    )

    return servePlaceholder()
  } finally {
    clearTimeout(timeoutId)
  }
}

function servePlaceholder() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 750" width="100%" height="100%">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0e1726" />
        <stop offset="100%" stop-color="#030712" />
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <rect x="20" y="20" width="460" height="710" rx="16" fill="none" stroke="#0071eb" stroke-opacity="0.1" stroke-width="2"/>
    <g transform="translate(250, 320)" stroke="#0071eb" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.3">
      <rect x="-30" y="-30" width="60" height="60" rx="6" />
      <circle cx="-10" cy="-10" r="6" />
      <path d="M-30 20 L-10 -5 L10 15 L20 5 L30 20" />
    </g>
    <text x="250" y="420" fill="#4b5563" font-family="system-ui, sans-serif" font-size="20" font-weight="700" text-anchor="middle" letter-spacing="1">IMAGE UNAVAILABLE</text>
    <text x="250" y="450" fill="#374151" font-family="system-ui, sans-serif" font-size="14" font-weight="500" text-anchor="middle">Network Connection Issue</text>
  </svg>`

  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
