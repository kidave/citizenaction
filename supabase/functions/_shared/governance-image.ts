import { DOMParser, XMLSerializer } from "npm:@xmldom/xmldom@0.8.10";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/svg+xml", "svg"],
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
  const ipLiteral = /^\[?[0-9a-f:.]+\]?$/i.test(host);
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
    Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Referer: referer,
    "Accept-Language": "en-US,en;q=0.9",
  };
}

function sanitizeSvg(sourceBytes: Uint8Array): Uint8Array {
  const source = new TextDecoder().decode(sourceBytes).replace(/^\uFEFF/, "").trim();
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
    throw new Error("SVG files with document types or entities are not supported.");
  }

  let parseFailed = false;
  const parser = new DOMParser({
    errorHandler: {
      warning: () => {},
      error: () => { parseFailed = true; },
      fatalError: () => { parseFailed = true; },
    },
  });
  const document = parser.parseFromString(source, "image/svg+xml");
  const root = document.documentElement;
  if (parseFailed || !root || root.localName?.toLowerCase() !== "svg") {
    throw new Error("The SVG file is invalid.");
  }
  if (root.namespaceURI && root.namespaceURI !== "http://www.w3.org/2000/svg") {
    throw new Error("The SVG namespace is not supported.");
  }
  if (!root.namespaceURI) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");

  // Drop comments and processing instructions outside the root, including
  // xml-stylesheet declarations that could load external resources.
  for (const child of Array.from(document.childNodes)) {
    if (child !== root) document.removeChild(child);
  }

  const allowedTags = new Set([
    "svg", "g", "defs", "path", "rect", "circle", "ellipse", "line",
    "polyline", "polygon", "linearGradient", "radialGradient", "stop",
    "clipPath", "mask", "title", "desc", "text", "tspan",
  ]);
  const allowedAttributes = new Set([
    "xmlns", "id", "viewBox", "width", "height", "x", "y", "x1", "y1",
    "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points",
    "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width",
    "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
    "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
    "opacity", "transform", "clip-path", "mask", "offset", "stop-color",
    "stop-opacity", "gradientUnits", "gradientTransform", "spreadMethod",
    "clipPathUnits", "maskUnits", "maskContentUnits", "preserveAspectRatio",
    "font-family", "font-size", "font-weight", "font-style", "text-anchor",
    "dominant-baseline", "letter-spacing",
  ]);
  const safeUrlReference = /^url\(#[\w:.-]+\)$/i;
  const safeAttributeValue = (name: string, value: string) => {
    if (/javascript:|data:|https?:|\bexpression\s*\(|@import|\/\//i.test(value)) return false;
    if (/^(fill|stroke|clip-path|mask)$/i.test(name) && /url\s*\(/i.test(value)) {
      return safeUrlReference.test(value.trim());
    }
    return true;
  };

  const cleanNode = (node: Element) => {
    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name;
      const value = attribute.value;
      const isRootNamespace = node === root && name === "xmlns" &&
        value === "http://www.w3.org/2000/svg";
      if (
        (!isRootNamespace && !allowedAttributes.has(name)) ||
        (!isRootNamespace && !safeAttributeValue(name, value))
      ) {
        node.removeAttribute(name);
      }
    }

    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 1) {
        const element = child as Element;
        if (!allowedTags.has(element.localName)) {
          node.removeChild(child);
        } else {
          cleanNode(element);
        }
      } else if (child.nodeType !== 3 && child.nodeType !== 4) {
        node.removeChild(child);
      }
    }
  };

  cleanNode(root);
  const sanitized = new XMLSerializer().serializeToString(document);
  if (!sanitized || sanitized.length > MAX_BYTES) {
    throw new Error("The sanitized SVG is empty or exceeds the 5 MB limit.");
  }
  return new TextEncoder().encode(sanitized);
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

  const text = new TextDecoder().decode(bytes.slice(0, Math.min(bytes.length, 4096)));
  if (/^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(text)) {
    return { contentType: "image/svg+xml", extension: "svg" };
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

  const detected = detectImageType(bytes);
  if (!detected || !ALLOWED_TYPES.has(detected.contentType)) {
    throw new Error("URL must return a valid JPG, PNG, WebP, or SVG image file.");
  }

  const safeBytes = detected.contentType === "image/svg+xml" ? sanitizeSvg(bytes) : bytes;
  if (safeBytes.byteLength > MAX_BYTES) throw new Error("Image must be 5 MB or smaller.");

  return { bytes: safeBytes, ...detected };
}
