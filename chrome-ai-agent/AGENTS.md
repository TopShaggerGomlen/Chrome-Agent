# AGENTS.md

## Project rules

This project is a Chrome Manifest V3 browser AI agent.

Follow these rules:

1. Do not hardcode API keys in extension files.
2. Keep secrets only in `server/.env` or `server/.runtime-secrets.json`.
3. Support runtime provider modes:
   - `openai_api_key`
   - `claude_api_key`
   - `openai_signin_codex`
   - `qwen3_vl_ollama`
4. Do not add a domain allowlist. The extension should use `<all_urls>`.
5. Run validated browser actions automatically without an action-approval prompt.
6. Run task-required ordinary submit/search/find actions automatically without asking for approval, unless the user explicitly prohibits submission.
7. Do not type into password, OTP, credit card, CVV/CVC, or secret fields.
8. Block high-risk irreversible actions such as payment, purchase, financial transfer, crypto transfer, account deletion, or destructive delete/remove actions.
9. Keep extension code plain JavaScript unless the user asks to add a framework.
10. Prefer minimal, readable code.
11. Test syntax before finishing:
    - `node --check server/index.js`
    - `node --check server/agent-protocol.js`
    - `node --check server/codex-exec-utils.js`
    - `node --check server/file-utils.js`
    - `node --check server/ollama-client.js`
    - `node --check server/provider-config.js`
    - `node --check extension/agent-memory-utils.js`
    - `node --check extension/sidepanel.js`
    - `node --check extension/background.js`
    - `node --check extension/content.js`
    - `npm test` from `server/`
12. If changing Chrome permissions, explain why.
13. Preserve the architecture: extension side panel + DOM-first content script + on-demand screenshot/debugger fallback + local backend.
14. Keep the side panel dark, chat-first, and free of a separate Collection Mode.
15. Treat multi-page extraction, document context, and XLSX output as normal chat capabilities.
