import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  adaptiveRuntimeProfile,
  callOllamaStructured,
  getOllamaStatus,
  normalizeOllamaBaseUrl,
  pullOllamaModel,
  streamOllamaText,
  versionAtLeast
} from "./ollama-client.js";

async function withServer(handler, callback) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    return await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function requestBody(request) {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

function settings(baseUrl) {
  return {
    ollamaBaseUrl: baseUrl,
    ollamaApiKey: "",
    qwen3VlModel: "qwen3-vl:8b",
    ollamaContext: 0
  };
}

test("normalizes native Ollama URLs and rejects embedded credentials", () => {
  assert.equal(normalizeOllamaBaseUrl("http://localhost:11434/v1/"), "http://localhost:11434");
  assert.equal(normalizeOllamaBaseUrl("https://example.com/ollama/"), "https://example.com/ollama");
  assert.throws(() => normalizeOllamaBaseUrl("ftp://localhost"), /http or https/);
  assert.throws(() => normalizeOllamaBaseUrl("https://user:pass@example.com"), /API key field/);
});

test("selects adaptive context and keep-alive tiers", () => {
  const high = adaptiveRuntimeProfile({
    baseUrl: "http://localhost:11434",
    totalMemory: 32 * 1024 ** 3,
    freeMemory: 12 * 1024 ** 3
  });
  const medium = adaptiveRuntimeProfile({
    baseUrl: "http://localhost:11434",
    totalMemory: 20 * 1024 ** 3,
    freeMemory: 6 * 1024 ** 3
  });
  const low = adaptiveRuntimeProfile({
    baseUrl: "http://localhost:11434",
    totalMemory: 12 * 1024 ** 3,
    freeMemory: 2 * 1024 ** 3
  });

  assert.deepEqual([high.numCtx, high.keepAlive], [65536, "5m"]);
  assert.deepEqual([medium.numCtx, medium.keepAlive], [32768, "2m"]);
  assert.deepEqual([low.numCtx, low.keepAlive], [16384, 0]);
  const remote = adaptiveRuntimeProfile({
    baseUrl: "https://ollama.example.com",
    totalMemory: 8 * 1024 ** 3,
    freeMemory: 1 * 1024 ** 3
  });
  assert.deepEqual([remote.numCtx, remote.keepAlive], [65536, "5m"]);
});

test("sends screenshots and attached images with a structured Qwen3-VL request", async () => {
  let captured;
  await withServer(async (request, response) => {
    captured = await requestBody(request);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({
      message: { content: '{"reply":"ok","actions":[]}' },
      done: true
    }));
  }, async baseUrl => {
    const result = await callOllamaStructured({
      settings: settings(baseUrl),
      instructions: "Return JSON",
      input: "Inspect the page",
      screenshot: { dataUrl: "data:image/jpeg;base64,c2NyZWVu" },
      images: [{ dataUrl: "data:image/png;base64,YXR0YWNoZWQ=" }],
      schema: { type: "object" }
    });
    assert.equal(result.content, '{"reply":"ok","actions":[]}');
  });

  assert.equal(captured.model, "qwen3-vl:8b");
  assert.deepEqual(captured.messages[1].images, ["c2NyZWVu", "YXR0YWNoZWQ="]);
  assert.deepEqual(captured.format, { type: "object" });
  assert.equal(captured.think, false);
  assert.equal(captured.options.temperature, 0);
});

test("falls back to JSON mode when an endpoint rejects JSON schemas", async () => {
  const formats = [];
  await withServer(async (request, response) => {
    const body = await requestBody(request);
    formats.push(body.format);
    if (formats.length === 1) {
      response.statusCode = 422;
      response.end("schema unsupported");
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ message: { content: '{"reply":"ok"}' } }));
  }, async baseUrl => {
    const result = await callOllamaStructured({
      settings: settings(baseUrl),
      instructions: "Return JSON",
      input: "test",
      schema: { type: "object" }
    });
    assert.equal(result.schemaFallbackUsed, true);
  });

  assert.deepEqual(formats, [{ type: "object" }, "json"]);
});

test("repairs one invalid structured response", async () => {
  let calls = 0;
  await withServer(async (request, response) => {
    await requestBody(request);
    calls += 1;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({
      message: { content: calls === 1 ? "not json" : '{"reply":"repaired"}' }
    }));
  }, async baseUrl => {
    const result = await callOllamaStructured({
      settings: settings(baseUrl),
      instructions: "Return JSON",
      input: "test",
      schema: { type: "object" }
    });
    assert.equal(result.repairUsed, true);
    assert.equal(result.content, '{"reply":"repaired"}');
  });
  assert.equal(calls, 2);
});

test("downgrades context once after an out-of-memory response", async () => {
  const contexts = [];
  await withServer(async (request, response) => {
    const body = await requestBody(request);
    contexts.push(body.options.num_ctx);
    if (contexts.length === 1) {
      response.statusCode = 500;
      response.end("out of memory");
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ message: { content: '{"reply":"recovered"}' } }));
  }, async baseUrl => {
    await callOllamaStructured({
      settings: { ...settings(baseUrl), ollamaContext: 32768 },
      instructions: "Return JSON",
      input: "test",
      schema: { type: "object" }
    });
  });

  assert.deepEqual(contexts, [32768, 16384]);
});

test("streams native Ollama NDJSON content without thinking output", async () => {
  let captured;
  await withServer(async (request, response) => {
    captured = await requestBody(request);
    response.setHeader("Content-Type", "application/x-ndjson");
    response.write(`${JSON.stringify({ message: { content: "Hello" }, done: false })}\n`);
    response.end(`${JSON.stringify({ message: { content: " world" }, done: true })}\n`);
  }, async baseUrl => {
    let output = "";
    for await (const delta of streamOllamaText({
      settings: settings(baseUrl),
      instructions: "Reply",
      input: "test",
      screenshot: { dataUrl: "data:image/jpeg;base64,c3RyZWFtLXNjcmVlbg==" },
      images: [{ dataUrl: "data:image/png;base64,c3RyZWFtLWF0dGFjaGVk" }]
    })) output += delta;
    assert.equal(output, "Hello world");
  });
  assert.deepEqual(captured.messages[1].images, ["c3RyZWFtLXNjcmVlbg==", "c3RyZWFtLWF0dGFjaGVk"]);
  assert.equal(captured.think, false);
});

test("propagates cancellation through a streaming Ollama response", async () => {
  await withServer(async (request, response) => {
    await requestBody(request);
    response.setHeader("Content-Type", "application/x-ndjson");
    response.write(`${JSON.stringify({ message: { content: "first" }, done: false })}\n`);
    setTimeout(() => response.end(`${JSON.stringify({ message: { content: "late" }, done: true })}\n`), 1000);
  }, async baseUrl => {
    const controller = new AbortController();
    const stream = streamOllamaText({
      settings: settings(baseUrl),
      instructions: "Reply",
      input: "test",
      signal: controller.signal
    });
    assert.equal((await stream.next()).value, "first");
    controller.abort();
    await assert.rejects(stream.next(), /abort/i);
  });
});

test("reports ready model status and streams pull progress", async () => {
  await withServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/version") {
      response.end('{"version":"0.12.7"}');
    } else if (request.url === "/api/tags") {
      response.end('{"models":[{"name":"qwen3-vl:8b","size":6100000000}]}');
    } else if (request.url === "/api/ps") {
      response.end('{"models":[{"name":"qwen3-vl:8b","size_vram":5000000000}]}');
    } else if (request.url === "/api/pull") {
      await requestBody(request);
      response.setHeader("Content-Type", "application/x-ndjson");
      response.end('{"status":"pulling","total":100,"completed":50}\n{"status":"success"}\n');
    } else {
      response.statusCode = 404;
      response.end("{}");
    }
  }, async baseUrl => {
    const status = await getOllamaStatus(settings(baseUrl));
    assert.equal(status.reachable, true);
    assert.equal(status.compatible, true);
    assert.equal(status.installed, true);
    assert.equal(status.running, true);

    const progress = [];
    for await (const item of pullOllamaModel(settings(baseUrl))) progress.push(item.status);
    assert.deepEqual(progress, ["pulling", "success"]);
  });
});

test("reports an unreachable Ollama endpoint without throwing", async () => {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  const status = await getOllamaStatus(settings(`http://127.0.0.1:${port}`));
  assert.equal(status.reachable, false);
  assert.equal(status.installed, false);
  assert.match(status.error, /fetch|connect|refused/i);
});

test("compares Ollama versions", () => {
  assert.equal(versionAtLeast("0.12.7"), true);
  assert.equal(versionAtLeast("0.13.0"), true);
  assert.equal(versionAtLeast("0.12.6"), false);
});
