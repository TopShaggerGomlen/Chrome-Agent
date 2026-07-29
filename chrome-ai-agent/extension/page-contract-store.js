(() => {
  const core = globalThis.ChromeAgentPageContractCore;
  if (!core) return;

  const DEFAULT_DATABASE_NAME = "chrome-ai-agent-page-contracts";
  const DATABASE_VERSION = 1;
  const SCHEMA_VERSION = 1;

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction was aborted."));
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed."));
    });
  }

  function sessionRange(sessionId) {
    return IDBKeyRange.bound(
      [sessionId, 0],
      [sessionId, Number.MAX_SAFE_INTEGER]
    );
  }

  function approximateBytes(value) {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  }

  function openDatabase(databaseName) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("sessions")) {
          database.createObjectStore("sessions", { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains("captures")) {
          const captures = database.createObjectStore("captures", { keyPath: "id" });
          captures.createIndex("bySessionSequence", ["sessionId", "sequence"], { unique: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open the page-contract database."));
      request.onblocked = () => reject(new Error("The page-contract database upgrade is blocked."));
    });
  }

  async function openStore(options = {}) {
    const databaseName = String(options.databaseName || DEFAULT_DATABASE_NAME);
    const maxCaptures = Math.max(1, Math.min(
      core.LIMITS.maxCaptures,
      Math.floor(Number(options.maxCaptures) || core.LIMITS.maxCaptures)
    ));
    const database = await openDatabase(databaseName);

    async function createSession(input = {}) {
      const now = new Date().toISOString();
      const session = {
        id: String(input.id || crypto.randomUUID()),
        schemaVersion: SCHEMA_VERSION,
        active: Boolean(input.active),
        createdAt: input.createdAt || now,
        updatedAt: now,
        captureCount: 0,
        approximateBytes: 0,
        warnings: []
      };
      const transaction = database.transaction("sessions", "readwrite");
      transaction.objectStore("sessions").add(session);
      await transactionDone(transaction);
      return session;
    }

    async function getOrCreateActiveSession() {
      const transaction = database.transaction("sessions", "readonly");
      const sessions = await requestResult(transaction.objectStore("sessions").getAll());
      await transactionDone(transaction);
      const compatible = sessions
        .filter(session => session?.active && session.schemaVersion === SCHEMA_VERSION)
        .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))[0];
      if (compatible) return compatible;
      return createSession({ active: true });
    }

    async function listCaptures(sessionId) {
      const transaction = database.transaction("captures", "readonly");
      const index = transaction.objectStore("captures").index("bySessionSequence");
      const captures = await requestResult(index.getAll(sessionRange(sessionId)));
      await transactionDone(transaction);
      return captures.filter(capture => capture.schemaVersion === SCHEMA_VERSION);
    }

    async function addCapture(sessionId, capture) {
      const transaction = database.transaction(["sessions", "captures"], "readwrite");
      const sessions = transaction.objectStore("sessions");
      const captures = transaction.objectStore("captures");
      const index = captures.index("bySessionSequence");
      const session = await requestResult(sessions.get(sessionId));
      if (!session) {
        transaction.abort();
        throw new Error("Page-contract session was not found.");
      }
      const count = await requestResult(index.count(sessionRange(sessionId)));
      if (count >= maxCaptures) {
        transaction.abort();
        throw Object.assign(new Error(`Page-contract session reached its ${maxCaptures} capture limit.`), {
          code: "PAGE_CONTRACT_CAPTURE_LIMIT"
        });
      }
      const record = {
        ...capture,
        id: String(capture?.id || crypto.randomUUID()),
        sessionId,
        sequence: Math.max(1, Math.floor(Number(capture?.sequence) || count + 1)),
        schemaVersion: SCHEMA_VERSION,
        capturedAt: capture?.capturedAt || new Date().toISOString()
      };
      record.approximateBytes = approximateBytes(record);
      captures.add(record);
      sessions.put({
        ...session,
        updatedAt: new Date().toISOString(),
        captureCount: count + 1,
        approximateBytes: Math.max(0, Number(session.approximateBytes) || 0) + record.approximateBytes
      });
      try {
        await transactionDone(transaction);
        return record;
      } catch (error) {
        throw Object.assign(new Error("Capture assembled but could not be persisted."), {
          code: "PAGE_CONTRACT_STORAGE_FAILED",
          cause: error,
          capture: record
        });
      }
    }

    async function removeCapture(sessionId, captureId) {
      const transaction = database.transaction(["sessions", "captures"], "readwrite");
      const sessions = transaction.objectStore("sessions");
      const captures = transaction.objectStore("captures");
      const record = await requestResult(captures.get(String(captureId)));
      if (record?.sessionId === sessionId) captures.delete(record.id);
      const session = await requestResult(sessions.get(sessionId));
      if (session && record?.sessionId === sessionId) {
        sessions.put({
          ...session,
          updatedAt: new Date().toISOString(),
          captureCount: Math.max(0, Number(session.captureCount || 0) - 1),
          approximateBytes: Math.max(0, Number(session.approximateBytes || 0) - Number(record.approximateBytes || 0))
        });
      }
      await transactionDone(transaction);
    }

    async function clearSession(sessionId) {
      const transaction = database.transaction(["sessions", "captures"], "readwrite");
      const sessions = transaction.objectStore("sessions");
      const index = transaction.objectStore("captures").index("bySessionSequence");
      const cursorRequest = index.openCursor(sessionRange(sessionId));
      await new Promise((resolve, reject) => {
        cursorRequest.onerror = () => reject(cursorRequest.error || new Error("Could not clear captures."));
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) {
            resolve();
            return;
          }
          cursor.delete();
          cursor.continue();
        };
      });
      const session = await requestResult(sessions.get(sessionId));
      if (session) {
        sessions.put({
          ...session,
          updatedAt: new Date().toISOString(),
          captureCount: 0,
          approximateBytes: 0
        });
      }
      await transactionDone(transaction);
    }

    async function estimateCapacity() {
      let estimate = {};
      try {
        estimate = await navigator.storage?.estimate?.() || {};
      } catch (_) {
        estimate = {};
      }
      const quota = Math.max(0, Number(estimate.quota) || core.LIMITS.softSessionBytes);
      const usage = Math.max(0, Number(estimate.usage) || 0);
      const available = Math.max(0, quota - usage);
      return {
        quota,
        usage,
        available,
        effectiveSoftLimit: Math.min(core.LIMITS.softSessionBytes, available)
      };
    }

    async function iterateCaptures(sessionId, callback) {
      let nextSequence = 0;
      while (true) {
        const transaction = database.transaction("captures", "readonly");
        const index = transaction.objectStore("captures").index("bySessionSequence");
        const range = IDBKeyRange.bound(
          [sessionId, nextSequence],
          [sessionId, Number.MAX_SAFE_INTEGER]
        );
        const cursor = await requestResult(index.openCursor(range));
        await transactionDone(transaction);
        if (!cursor) break;
        const capture = cursor.value;
        await callback(capture);
        nextSequence = Number(capture.sequence) + 1;
      }
    }

    return Object.freeze({
      createSession,
      getOrCreateActiveSession,
      listCaptures,
      addCapture,
      removeCapture,
      clearSession,
      estimateCapacity,
      iterateCaptures,
      close() {
        database.close();
      }
    });
  }

  globalThis.ChromeAgentPageContractStore = Object.freeze({
    openStore
  });
})();
