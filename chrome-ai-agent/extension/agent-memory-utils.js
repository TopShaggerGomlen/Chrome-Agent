(function exposeAgentMemoryUtils(root) {
  const MAX_AGENT_MEMORY_CHARS = 50000;

  function cleanMemory(value) {
    return String(value || "")
      .replace(/\u0000/g, "")
      .trim()
      .slice(0, MAX_AGENT_MEMORY_CHARS);
  }

  function mergeAgentMemory(current, incoming) {
    const next = cleanMemory(incoming);
    return next || cleanMemory(current);
  }

  function canonicalAttachmentName(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/\s*(?:\[\d+\]|\(\d+\))(?=\.[^.]+$)/, "")
      .trim();
  }

  function selectConversationAttachments(messages, maxAttachments = 5) {
    const selected = [];
    const seen = new Set();
    const attachments = (Array.isArray(messages) ? messages : [])
      .flatMap(message => Array.isArray(message?.attachments) ? message.attachments : []);

    for (const attachment of attachments.reverse()) {
      const key = attachment?.kind === "workbook"
        ? "workbook"
        : `${attachment?.kind || "file"}:${canonicalAttachmentName(attachment?.name)}`;
      if (!attachment?.blobId || seen.has(key)) continue;
      seen.add(key);
      selected.push(attachment);
      if (selected.length >= maxAttachments) break;
    }

    return selected.reverse();
  }

  root.ChromeAgentMemoryUtils = {
    MAX_AGENT_MEMORY_CHARS,
    canonicalAttachmentName,
    cleanMemory,
    mergeAgentMemory,
    selectConversationAttachments
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.ChromeAgentMemoryUtils;
  }
})(globalThis);
