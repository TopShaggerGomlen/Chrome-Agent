import os from "node:os";

const DEFAULT_CONTEXT = 65536;
const OLLAMA_MIN_VERSION = "0.12.7";
const OOM_PATTERN = /out of memory|cannot allocate|allocation failed|insufficient memory|cuda.*memory|vulkan.*memory/i;

export function normalizeOllamaBaseUrl(value) {
  const source = String(value || "http://localhost:11434").trim();
  const url = new URL(source);

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Ollama URL must use http or https.");
  }
  if (url.username || url.password) {
    throw new Error("Do not embed credentials in the Ollama URL. Use the API key field.");
  }

  url.search = "";
  url.hash = "";
  url.pathname = url.pathname.replace(/\/v1\/?$/i, "").replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function isLocalOllamaUrl(value) {
  const hostname = new URL(normalizeOllamaBaseUrl(value)).hostname.toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

export function adaptiveRuntimeProfile({
  baseUrl,
  totalMemory = os.totalmem(),
  freeMemory = os.freemem(),
  contextOverride
}) {
  const totalGb = totalMemory / (1024 ** 3);
  const freeGb = freeMemory / (1024 ** 3);
  const local = isLocalOllamaUrl(baseUrl);
  const numCtx = Number.isInteger(contextOverride) && contextOverride >= 4096
    ? contextOverride
    : !local || totalGb >= 24
      ? 65536
      : totalGb >= 16
        ? 32768
        : 16384;
  const keepAlive = !local || freeGb >= 8 ? "5m" : freeGb >= 4 ? "2m" : 0;

  return {
    mode: "adaptive",
    local,
    numCtx,
    keepAlive,
    totalMemoryGb: Math.round(totalGb * 10) / 10,
    freeMemoryGb: Math.round(freeGb * 10) / 10
  };
}

function lowerContext(numCtx) {
  if (numCtx > 32768) return 32768;
  if (numCtx > 16384) return 16384;
  if (numCtx > 8192) return 8192;
  if (numCtx > 4096) return 4096;
  return 0;
}

function dataUrlBase64(value) {
  const match = String(value || "").match(/^data:[^;]+;base64,(.+)$/);
  return match?.[1] || "";
}

function imagePayloads(screenshot, images = []) {
  return [
    dataUrlBase64(screenshot?.dataUrl),
    ...images.map(image => dataUrlBase64(image?.dataUrl))
  ].filter(Boolean);
}

function apiUrl(baseUrl, endpoint) {
  return `${normalizeOllamaBaseUrl(baseUrl)}${endpoint}`;
}

function requestHeaders(apiKey) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

function createRequestSignal(signal, timeoutMs) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener?.("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Ollama request timed out.")), timeoutMs);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", abort);
    }
  };
}

async function ollamaFetch(settings, endpoint, options = {}, signal, timeoutMs = 300000) {
  const requestSignal = createRequestSignal(signal, timeoutMs);
  try {
    const response = await fetch(apiUrl(settings.ollamaBaseUrl, endpoint), {
      ...options,
      headers: {
        ...requestHeaders(settings.ollamaApiKey),
        ...(options.headers || {})
      },
      signal: requestSignal.signal
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const error = new Error(body || `Ollama request failed with status ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    response.ollamaCleanup = requestSignal.cleanup;
    return response;
  } catch (error) {
    requestSignal.cleanup();
    throw error;
  }
}

function chatBody({ settings, instructions, input, screenshot, images, stream, format, profile }) {
  return {
    model: settings.qwen3VlModel,
    messages: [
      { role: "system", content: instructions },
      {
        role: "user",
        content: input,
        images: imagePayloads(screenshot, images)
      }
    ],
    stream,
    think: false,
    keep_alive: profile.keepAlive,
    options: {
      temperature: format ? 0 : 0.2,
      num_ctx: profile.numCtx
    },
    ...(format ? { format } : {})
  };
}

async function chatOnce(args, profile, format) {
  const response = await ollamaFetch(args.settings, "/api/chat", {
    method: "POST",
    body: JSON.stringify(chatBody({ ...args, stream: false, format, profile }))
  }, args.signal);
  try {
    return await response.json();
  } finally {
    response.ollamaCleanup?.();
  }
}

export async function callOllamaStructured(args) {
  let profile = adaptiveRuntimeProfile({
    baseUrl: args.settings.ollamaBaseUrl,
    contextOverride: args.settings.ollamaContext
  });
  let format = args.schema;
  let schemaFallbackUsed = false;
  let repairUsed = false;

  while (true) {
    try {
      const response = await chatOnce(args, profile, format);
      const content = String(response?.message?.content || "");
      try {
        JSON.parse(content);
      } catch (error) {
        if (!repairUsed) {
          repairUsed = true;
          format = "json";
          args = {
            ...args,
            input: `${args.input}\n\nReturn valid JSON only. Repair this invalid prior response:\n${content.slice(0, 6000)}`
          };
          continue;
        }
      }
      return {
        content,
        metrics: response,
        runtimeProfile: profile,
        schemaFallbackUsed,
        repairUsed
      };
    } catch (error) {
      if (format && typeof format === "object" && [400, 404, 422].includes(error.status)) {
        format = "json";
        schemaFallbackUsed = true;
        continue;
      }
      const nextContext = OOM_PATTERN.test(error.message) ? lowerContext(profile.numCtx) : 0;
      if (nextContext) {
        profile = { ...profile, numCtx: nextContext, keepAlive: 0, downgraded: true };
        continue;
      }
      throw error;
    }
  }
}

async function* readNdjson(response, signal) {
  if (!response.body) throw new Error("Ollama returned no response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      if (signal?.aborted) throw new Error("Request aborted.");
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const part = JSON.parse(line);
        if (part.error) throw new Error(String(part.error));
        yield part;
      }
      if (done) break;
    }

    if (buffer.trim()) {
      const part = JSON.parse(buffer);
      if (part.error) throw new Error(String(part.error));
      yield part;
    }
  } finally {
    response.ollamaCleanup?.();
  }
}

export async function* streamOllamaText(args) {
  let profile = adaptiveRuntimeProfile({
    baseUrl: args.settings.ollamaBaseUrl,
    contextOverride: args.settings.ollamaContext
  });
  let emitted = false;

  while (true) {
    try {
      const response = await ollamaFetch(args.settings, "/api/chat", {
        method: "POST",
        body: JSON.stringify(chatBody({ ...args, stream: true, format: null, profile }))
      }, args.signal);
      for await (const part of readNdjson(response, args.signal)) {
        const content = String(part?.message?.content || "");
        if (content) {
          emitted = true;
          yield content;
        }
      }
      return;
    } catch (error) {
      const nextContext = !emitted && OOM_PATTERN.test(error.message) ? lowerContext(profile.numCtx) : 0;
      if (!nextContext) throw error;
      profile = { ...profile, numCtx: nextContext, keepAlive: 0, downgraded: true };
    }
  }
}

function parseVersion(value) {
  return String(value || "").split(/[.-]/).slice(0, 3).map(part => Number(part) || 0);
}

export function versionAtLeast(value, minimum = OLLAMA_MIN_VERSION) {
  const current = parseVersion(value);
  const required = parseVersion(minimum);
  for (let index = 0; index < 3; index += 1) {
    if (current[index] > required[index]) return true;
    if (current[index] < required[index]) return false;
  }
  return true;
}

async function getJson(settings, endpoint, signal) {
  const response = await ollamaFetch(settings, endpoint, { method: "GET" }, signal, 5000);
  try {
    return await response.json();
  } finally {
    response.ollamaCleanup?.();
  }
}

export async function getOllamaStatus(settings, signal) {
  const runtimeProfile = adaptiveRuntimeProfile({
    baseUrl: settings.ollamaBaseUrl,
    contextOverride: settings.ollamaContext
  });

  try {
    const [versionResult, tagsResult, runningResult] = await Promise.allSettled([
      getJson(settings, "/api/version", signal),
      getJson(settings, "/api/tags", signal),
      getJson(settings, "/api/ps", signal)
    ]);
    const version = versionResult.status === "fulfilled" ? String(versionResult.value?.version || "") : "";
    if (tagsResult.status === "rejected") throw tagsResult.reason;
    const models = tagsResult.status === "fulfilled" ? tagsResult.value?.models || [] : [];
    const runningModels = runningResult.status === "fulfilled" ? runningResult.value?.models || [] : [];
    const installedModel = models.find(item => item.name === settings.qwen3VlModel || item.model === settings.qwen3VlModel);
    const runningModel = runningModels.find(item => item.name === settings.qwen3VlModel || item.model === settings.qwen3VlModel);

    return {
      reachable: true,
      version,
      compatible: !version || versionAtLeast(version),
      minimumVersion: OLLAMA_MIN_VERSION,
      installed: Boolean(installedModel),
      running: Boolean(runningModel),
      model: settings.qwen3VlModel,
      size: Number(installedModel?.size) || 0,
      sizeVram: Number(runningModel?.size_vram) || 0,
      runtimeProfile,
      canPull: true,
      error: tagsResult.status === "rejected" ? tagsResult.reason.message : ""
    };
  } catch (error) {
    return {
      reachable: false,
      version: "",
      compatible: false,
      minimumVersion: OLLAMA_MIN_VERSION,
      installed: false,
      running: false,
      model: settings.qwen3VlModel,
      size: 0,
      sizeVram: 0,
      runtimeProfile,
      canPull: false,
      error: error.message || "Ollama is unavailable."
    };
  }
}

export async function* pullOllamaModel(settings, signal) {
  const response = await ollamaFetch(settings, "/api/pull", {
    method: "POST",
    body: JSON.stringify({ model: settings.qwen3VlModel, stream: true })
  }, signal, 24 * 60 * 60 * 1000);
  for await (const part of readNdjson(response, signal)) yield part;
}
