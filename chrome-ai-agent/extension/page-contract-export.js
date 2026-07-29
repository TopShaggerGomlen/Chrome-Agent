(() => {
  const core = globalThis.ChromeAgentPageContractCore;
  if (!core) return;

  function safeFilename(value) {
    const normalized = String(value || "chrome-ai-agent-page-contracts.json")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    return normalized.toLowerCase().endsWith(".json") ? normalized : `${normalized}.json`;
  }

  function defaultBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function bundleEdges(metadata) {
    const fragments = [...core.bundleFragments(metadata, [])];
    return {
      prefix: fragments.slice(0, -1).join(""),
      suffix: fragments.at(-1)
    };
  }

  async function exportSession(options = {}) {
    const store = options.store;
    const session = options.session;
    if (!store || !session?.id) throw new Error("A page-contract store and session are required.");
    const now = typeof options.now === "function" ? options.now : () => new Date().toISOString();
    const storage = await store.estimateCapacity();
    const metadata = {
      sessionId: session.id,
      captureCount: Math.max(0, Math.floor(Number(session.captureCount) || 0)),
      createdAt: session.createdAt || "",
      exportedAt: now(),
      extensionVersion: chrome.runtime.getManifest().version,
      effectiveLimits: {
        maxFrames: core.LIMITS.maxFrames,
        maxElements: core.LIMITS.maxElements,
        maxCaptures: core.LIMITS.maxCaptures,
        softSessionBytes: storage.effectiveSoftLimit
      },
      storage,
      warnings: Array.isArray(session.warnings) ? session.warnings : []
    };
    const filename = safeFilename(options.suggestedName);
    const picker = options.savePicker === undefined
      ? globalThis.showSaveFilePicker?.bind(globalThis)
      : options.savePicker;
    const estimatedBytes = Math.max(0, Number(session.approximateBytes) || 0);
    const encoder = new TextEncoder();
    const edges = bundleEdges(metadata);

    if (typeof picker === "function") {
      const handle = await picker({
        suggestedName: filename,
        types: [{
          description: "JSON bundle",
          accept: { "application/json": [".json"] }
        }]
      });
      const writable = await handle.createWritable();
      let bytesWritten = 0;
      let closed = false;
      const write = async fragment => {
        const text = String(fragment);
        bytesWritten += encoder.encode(text).byteLength;
        await writable.write(text);
      };
      try {
        await write(edges.prefix);
        let first = true;
        await store.iterateCaptures(session.id, async capture => {
          if (!first) await write(",");
          await write(JSON.stringify(capture));
          first = false;
        });
        await write(edges.suffix);
        await writable.close();
        closed = true;
        return { mode: "stream", bytesWritten, filename };
      } catch (error) {
        if (!closed && typeof writable.abort === "function") {
          try {
            await writable.abort();
          } catch (_) {
            // Preserve the original write error.
          }
        }
        throw error;
      }
    }

    if (estimatedBytes > core.LIMITS.blobFallbackBytes) {
      throw Object.assign(
        new Error("This bundle is too large for an in-memory download. Use Chrome streaming file save."),
        { code: "PAGE_CONTRACT_STREAMING_REQUIRED" }
      );
    }

    const fragments = [edges.prefix];
    let first = true;
    await store.iterateCaptures(session.id, capture => {
      if (!first) fragments.push(",");
      fragments.push(JSON.stringify(capture));
      first = false;
    });
    fragments.push(edges.suffix);
    const blob = new Blob(fragments, { type: "application/json;charset=utf-8" });
    const blobDownload = options.blobDownload || defaultBlobDownload;
    await blobDownload(blob, filename);
    return { mode: "blob", bytesWritten: blob.size, filename };
  }

  globalThis.ChromeAgentPageContractExport = Object.freeze({
    exportSession
  });
})();
