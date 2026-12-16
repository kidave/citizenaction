const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

/**
 * Accept URLs copied from Markdown/chat as well as plain URLs.
 * Markdown escapes punctuation in link destinations (for example \\_ and \\&).
 */
export function normalizeImageSourceUrl(value: string): string {
  return String(value || "")
    .trim()
    .replace(/^<|>$/g, "")
    .replace(/^["']|["']$/g, "")
    .replace(/\\([_&?=#])/g, "$1");
}

function validatePublicHttpsUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(normalizeImageSourceUrl(value));
  } catch {
    throw new Error("Enter a valid image URL.");
  }

  const host = url.hostname.toLowerCase();
  const ipLiteral = /^\\[?[0-9a-f:.]+\\]?$/i.test(host);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    ipLiteral ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Only public HTTPS image URLs are supported.");
  }

  return url;
}

function getPlatformReferers(url: URL): string[] {
  const host = url.hostname.toLowerCase();

  // Instagram serves profile and post images from fbcdn.net too. Some of
  // those CDN hostnames retain an "instagram." prefix; others do not.
  if (
    host === "instagram.com" ||
    host.endsWith(".instagram.com") ||
    host.includes("instagram.") ||
    host.endsWith(".cdninstagram.com")
  ) {
    return ["https://www.instagram.com/", "https://www.facebook.com/"];
  }

  if (
    host === "facebook.com" ||
    host.endsWith(".facebook.com") ||
    host.endsWith(".fbcdn.net") ||
    host.endsWith(".fbsbx.com")
  ) {
    return ["https://www.facebook.com/", "https://www.instagram.com/"];
  }

  if (
    host === "licdn.com" ||
    host.endsWith(".licdn.com") ||
    host.endsWith(".linkedin.com")
  ) {
    return ["https://www.linkedin.com/"];
  }

  if (
    host === "twimg.com" ||
    host.endsWith(".twimg.com") ||
    host === "x.com" ||
    host.endsWith(".x.com") ||
    host.endsWith(".twitter.com")
  ) {
    return ["https://x.com/"];
  }

  return [];
}

function getRefererCandidates(sourceUrl: URL, requestUrl: URL): string[] {
  const candidates = [
    ...getPlatformReferers(sourceUrl),
    ...getPlatformReferers(requestUrl),
    sourceUrl.origin + "/",
    requestUrl.origin + "/",
  ];
  return [...new Set(candidates)];
}

function getRequestHeaders(referer: string): HeadersInit {
  return {
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Referer: referer,
    "Accept-Language": "en-US,en;q=0.9",
  };
}

function detectImageType(bytes: Uint8Array): { contentType: string; extension: string } | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { contentType: "image/png", extension: "png" };
  }

  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return { contentType: "image/webp", extension: "webp" };
  }

  return null;
}

async function fetchWithRefererFallback(sourceUrl: URL): Promise<Response> {
  const referers = getRefererCandidates(sourceUrl, sourceUrl);
  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (const referer of referers) {
    let requestUrl = new URL(sourceUrl);
    let response: Response | null = null;

    for (let redirect = 0; redirect <= 4; redirect += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);

      try {
        response = await fetch(requestUrl, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: getRequestHeaders(referer),
        });
      } catch (error) {
        lastError = error;
        response = null;
        break;
      } finally {
        clearTimeout(timeout);
      }

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirect === 4) {
          await response.body?.cancel();
          throw new Error("Image URL redirected too many times.");
        }

        const location = response.headers.get("location");
        if (!location) {
          await response.body?.cancel();
          throw new Error("Image URL returned an invalid redirect.");
        }

        await response.body?.cancel();
        requestUrl = validatePublicHttpsUrl(new URL(location, requestUrl).toString());
        continue;
      }

      break;
    }

    if (!response) continue;
    lastResponse = response;

    if (response.status === 401 || response.status === 403 || response.status === 429) {
      await response.body?.cancel();
      lastResponse = null;
      continue;
    }

    return response;
  }

  if (lastResponse) return lastResponse;
  if (lastError instanceof Error && lastError.name === "AbortError") {
    throw new Error("The image host took too long to respond. Try again or upload the image file directly.");
  }
  if (lastError instanceof Error) throw new Error(lastError.message);
  throw new Error(
    "The image host blocked the download. Check that the image is public, or download it and upload the file directly.",
  );
}

export async function fetchGovernanceImage(sourceUrl: string) {
  const url = validatePublicHttpsUrl(sourceUrl);
  const response = await fetchWithRefererFallback(url);

  if (!response.ok) {
    if (response.status === 401 || response.status === 403 || response.status === 429) {
      throw new Error(
        "The image host blocked the download. Check that the image is public, or download it and upload the file directly.",
      );
    }
    throw new Error(`Remote image returned HTTP ${response.status}.`);
  }

  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > MAX_BYTES) throw new Error("Image must be 5 MB or smaller.");

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) throw new Error("Remote image was empty.");
  if (bytes.byteLength > MAX_BYTES) throw new Error("Image must be 5 MB or smaller.");

  // CDN hosts sometimes return application/octet-stream or an incorrect MIME
  // type. Trust the file signature, not the remote Content-Type header.
  const detected = detectImageType(bytes);
  if (!detected || !ALLOWED_TYPES.has(detected.contentType)) {
    throw new Error("URL must return a valid JPG, PNG, or WebP image file.");
  }

  return { bytes, ...detected };
}
