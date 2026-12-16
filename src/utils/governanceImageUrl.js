/**
 * Normalize URL forms commonly copied from Markdown and chat before validating.
 * Keep this aligned with normalizeImageSourceUrl in the shared Edge Function.
 */
export function normalizeGovernanceImageUrl(value) {
  return String(value || "")
    .trim()
    .replace(/^<|>$/g, "")
    .replace(/^["']|["']$/g, "")
    .replace(/\\([_&?=#])/g, "$1");
}

export function isValidGovernanceImageUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(normalizeGovernanceImageUrl(value));
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !host.includes(":") &&
      !/^\\d{1,3}(\\.\\d{1,3}){3}$/.test(host) &&
      host !== "localhost" &&
      !host.endsWith(".localhost") &&
      !host.endsWith(".local") &&
      !host.endsWith(".internal")
    );
  } catch {
    return false;
  }
}

export const GOVERNANCE_IMAGE_URL_HELPER_TEXT =
  "Paste a direct public HTTPS image URL from Instagram, Facebook, LinkedIn, X, or another website. Public image CDN URLs are supported; profile/page links, private images, and expired links are not. JPG, PNG, WebP and sanitized SVG files are supported.";
