// Browser-side API helpers. Every call goes to our own /api (the Python
// backend) — API keys never touch the browser.

export class ApiError extends Error {
  status: number;
  code: string;
  data: Record<string, unknown>;

  constructor(message: string, status: number, code = "error", data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function timeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export async function apiFetch(path: string, opts: ApiOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { "X-Time-Zone": timeZone(), ...(opts.headers ?? {}) };
  let body: BodyInit | undefined;
  if (opts.body instanceof Blob || opts.body instanceof ArrayBuffer) {
    body = opts.body as BodyInit;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (body ? "POST" : "GET"),
      headers,
      body,
      signal: opts.signal,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new ApiError("Can't reach Ultron's backend. Is it running?", 0, "network");
  }
  if (!res.ok) {
    let data: Record<string, unknown> = {};
    try {
      data = await res.json();
    } catch {
      /* not JSON */
    }
    const message =
      typeof data.error === "string"
        ? data.error
        : res.status === 404
          ? "Backend route not found. Is the Python API running?"
          : res.status >= 500
            ? "Ultron's backend had a problem."
            : `Request failed (${res.status}).`;
    throw new ApiError(message, res.status, typeof data.code === "string" ? data.code : "error", data);
  }
  return res;
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const res = await apiFetch(path, opts);
  return (await res.json()) as T;
}

/** Iterate over newline-delimited JSON events from a streaming response. */
export async function* readNdjson<T = Record<string, unknown>>(res: Response): AsyncGenerator<T> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          try {
            yield JSON.parse(line) as T;
          } catch {
            /* skip malformed line */
          }
        }
      }
    }
    const tail = (buffer + decoder.decode()).trim();
    if (tail) {
      try {
        yield JSON.parse(tail) as T;
      } catch {
        /* ignore */
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function googleAuthUrl(opts: { perm?: string; returnTo?: string } = {}): string {
  const params = new URLSearchParams();
  if (opts.perm) params.set("perm", opts.perm);
  params.set("returnTo", opts.returnTo ?? window.location.pathname);
  return `/api/auth/google?${params.toString()}`;
}
