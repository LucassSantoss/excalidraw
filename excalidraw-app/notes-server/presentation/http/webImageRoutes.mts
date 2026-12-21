import { HttpError, methodNotAllowed } from "./http.mts";

import type { RouteRequest } from "./http.mts";

/** a picture on the web is brought in up to this size */
const MAX_IMAGE_SIZE = 15 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/** addresses of this computer and its network: never fetched */
const isPrivateHost = (hostname: string) => {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    (host.includes(":") &&
      (host === "::1" ||
        host.startsWith("::ffff:") ||
        /^f[cd]/.test(host) ||
        host.startsWith("fe80"))) ||
    /^(0|10|127)\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^\d+$/.test(host)
  );
};

/** the address of a picture on the web, or a 400 */
export const parseWebImageUrl = (raw: string | null) => {
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new HttpError(400, "invalid url");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new HttpError(400, "only http and https pictures");
  }
  if (isPrivateHost(url.hostname)) {
    throw new HttpError(403, "private address");
  }
  return url;
};

/**
 * `/api/web-image?url=…`: a picture on the web, fetched by the server for
 * the formatted text cards of the app (the app's page can't read pictures
 * of other sites). Only pictures, up to 15MB, and only for the app's own
 * requests (`X-Notes-App`, which other sites can't send without asking).
 */
export const createWebImageRoutes =
  (fetchImpl: typeof fetch = fetch) =>
  async ({ req, res, method }: RouteRequest) => {
    if (method !== "GET") {
      throw methodNotAllowed();
    }
    if (req.headers["x-notes-app"] !== "1") {
      throw new HttpError(403, "only the app asks for pictures");
    }
    const url = parseWebImageUrl(
      new URL(req.url ?? "/", "http://localhost").searchParams.get("url"),
    );
    let response: Response;
    try {
      response = await fetchImpl(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: "image/*" },
      });
    } catch {
      throw new HttpError(502, "couldn't reach the picture");
    }
    // a redirect can't lead into the computer's own network
    if (response.url) {
      parseWebImageUrl(response.url);
    }
    if (!response.ok) {
      throw new HttpError(
        502,
        `the picture's site answered ${response.status}`,
      );
    }
    const type = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!type.startsWith("image/")) {
      throw new HttpError(415, "not a picture");
    }
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_IMAGE_SIZE) {
      throw new HttpError(413, "picture too large");
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > MAX_IMAGE_SIZE) {
      throw new HttpError(413, "picture too large");
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(body);
  };
