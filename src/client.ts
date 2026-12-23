import { createHash } from "node:crypto";
import type { EasyhookConfig } from "./config.js";
import { EasyhookApiError } from "./errors.js";

export { EasyhookApiError };

export type QueryParams = Record<string, string | readonly string[]>;

export interface RequestOptions {
  query?: QueryParams;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface BinaryDownloadResult {
  bytes: Buffer;
  mimeType: string;
  filename: string | null;
  sizeBytes: number;
  sha256: string;
}

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

export class EasyhookClient {
  constructor(private readonly config: EasyhookConfig) {}

  get(path: string, query?: QueryParams, timeoutMs = 30_000): Promise<unknown> {
    return this.request(this.buildUrl(path, query), { method: "GET" }, timeoutMs);
  }

  post(path: string, body?: Record<string, unknown>, options?: RequestOptions): Promise<unknown> {
    const hasBody = body !== undefined;
    return this.request(
      this.buildUrl(path, options?.query),
      {
        method: "POST",
        headers: {
          ...(hasBody ? { "Content-Type": "application/json" } : {}),
          ...options?.headers,
        },
        ...(hasBody ? { body: JSON.stringify(body) } : {}),
      },
      options?.timeoutMs,
    );
  }

  put(path: string, body: Record<string, unknown>, options?: RequestOptions): Promise<unknown> {
    return this.request(
      this.buildUrl(path, options?.query),
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...options?.headers,
        },
        body: JSON.stringify(body),
      },
      options?.timeoutMs,
    );
  }

  patch(path: string, body: Record<string, unknown>, options?: RequestOptions): Promise<unknown> {
    return this.request(
      this.buildUrl(path, options?.query),
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...options?.headers,
        },
        body: JSON.stringify(body),
      },
      options?.timeoutMs,
    );
  }

  delete(path: string, options?: RequestOptions & { body?: Record<string, unknown> }): Promise<unknown> {
    const hasBody = options?.body !== undefined;
    return this.request(
      this.buildUrl(path, options?.query),
      {
        method: "DELETE",
        headers: {
          ...(hasBody ? { "Content-Type": "application/json" } : {}),
          ...options?.headers,
        },
        ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
      },
      options?.timeoutMs,
    );
  }

  // Session endpoints use a visitor bearer or a hosted URL capability, never the organization key.
  session(path: string, options: { origin?: string; accessToken?: string; body?: Record<string, unknown>; query?: QueryParams }) {
    const headers: Record<string, string> = {};
    if (options.origin) headers.Origin = options.origin;
    if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;
    if (options.body) headers["Content-Type"] = "application/json";
    return this.request(this.buildUrl(path, options.query), {
      method: options.body ? "POST" : "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    }, 30_000, false);
  }

  async downloadBinary(path: string, timeoutMs = 60_000, visitor?: { origin: string; accessToken: string }): Promise<BinaryDownloadResult> {
    const url = this.buildUrl(path);
    const headers = {
      Authorization: `Bearer ${visitor ? visitor.accessToken : this.config.apiKey}`,
      Accept: "*/*",
      ...(visitor ? { Origin: visitor.origin } : {}),
    };
    const initial = await fetch(url, {
      method: "GET",
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    let response = initial;
    if (initial.status >= 300 && initial.status < 400) {
      const location = initial.headers.get("location");
      if (!location) {
        throw new EasyhookApiError(initial.status, { error: "missing_redirect_location" });
      }
      const redirectUrl = new URL(location, url);
      const sameOrigin = redirectUrl.origin === url.origin;
      response = await fetch(redirectUrl, {
        method: "GET",
        headers: sameOrigin
          ? headers
          : { Accept: "*/*" },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    if (!response.ok) {
      const text = await response.text();
      throw new EasyhookApiError(response.status, parseResponse(text));
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_DOWNLOAD_BYTES) {
      throw new Error(`media_too_large: File exceeds the ${MAX_DOWNLOAD_BYTES} byte MCP download limit.`);
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error(`media_too_large: File exceeds the ${MAX_DOWNLOAD_BYTES} byte MCP download limit.`);
    }

    const bytes = Buffer.from(arrayBuffer);
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream";
    const filename = parseContentDispositionFilename(response.headers.get("content-disposition"));
    const sha256 = createHash("sha256").update(bytes).digest("hex");

    return {
      bytes,
      mimeType: contentType,
      filename,
      sizeBytes: bytes.byteLength,
      sha256,
    };
  }

  private buildUrl(path: string, query?: QueryParams): URL {
    if (path.split("/").some(segment => segment === "." || segment === "..")) {
      throw new Error("invalid_id: Use an exact resource identifier from a list tool.");
    }
    const url = new URL(path, this.config.baseUrl);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (Array.isArray(value)) {
        for (const item of value) url.searchParams.append(key, item);
      } else {
        url.searchParams.set(key, value as string);
      }
    }
    return url;
  }

  private async request(url: URL, init: RequestInit, timeoutMs = 30_000, organization = true): Promise<unknown> {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      headers: {
        ...(organization ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
        Accept: "application/json",
        ...init.headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    const payload = parseResponse(text);
    if (!response.ok) throw new EasyhookApiError(response.status, payload);
    return payload;
  }
}

function parseResponse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(header);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(header);
  if (quotedMatch?.[1]) return quotedMatch[1];
  const bareMatch = /filename=([^;\s]+)/i.exec(header);
  if (bareMatch?.[1]) return bareMatch[1];
  return null;
}
