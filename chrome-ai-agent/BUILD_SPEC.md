# Chrome AI Agent

## Product

Chrome AI Agent is a local Manifest V3 side-panel assistant with a dark,
chat-first interface. There is one normal conversation surface—no separate
Collection Mode and no action-approval screen.

The user can:

- chat about the current page with persistent conversation context;
- choose the provider and model from the composer;
- attach text, images, `.xlsx`, `.docx`, `.pptx`, and `.pdf` files;
- ask the agent to click, type, scroll, extract, or submit on the current page;
- collect information across multiple page states through the same chat;
- receive plain-text downloads or an updated copy of an attached `.xlsx`
  template.

## Interface

- Dark-only side panel.
- Minimal header: product name, backend status, Stop, and New chat.
- Large scrolling conversation area with safe Markdown rendering.
- Rounded bottom composer with:
  - `+` file upload on the left;
  - provider/model menu;
  - send button on the right.
- Compact live status while reading, thinking, acting, or updating a file.
- Current conversation and attachment blobs persist locally until New chat is
  selected.
- A concise model-maintained extraction memory persists with the current
  conversation. It carries verified identifiers, source dates, extracted
  values, unresolved fields, completed workflow sections, and the next step
  across page changes and later turns.

## Browser understanding and actions

Each planning step first reads bounded visible text, readable regions, and
interactive controls through a content script. The model receives opaque target
IDs with accessible names and state, but never receives CSS selectors, DOM
paths, element references, hidden text, or sensitive values. Normal actions run
through validated content-script targets.

When DOM context is insufficient or a DOM action fails operationally, the agent
captures a compressed screenshot as a second pass. Screenshot-coordinate
actions use Chrome DevTools Protocol only for the duration of that fallback
action. Safety failures stop without falling back. A task is capped at 40 page
steps and incomplete empty plans are automatically replanned up to three times.

Validated action batches run automatically. The extension does not ask for
action permission. The planner marks the workflow complete explicitly; until
then, the side panel keeps observing new page states and requesting the next
valid action without requiring another user message.

## Attachments

Per message limits:

- at most 5 files;
- at most 10 MB per file;
- at most 25 MB total.

Text files are read locally. Images are sent as image context to supported
providers. Workbooks, Word, PowerPoint, and PDF files are inspected by the
local backend and supplied as expanded bounded text context. Planning requests
retain up to 100 conversation messages, 250,000 history characters, and
300,000 attachment characters.

Only `.xlsx` is accepted for spreadsheet roundtrips. Legacy `.xls`,
macro-enabled `.xlsm`, and encrypted/invalid workbooks are rejected. Workbook
inspection supplies sheet names, inferred headers, and sample rows. If a target
sheet or column mapping is ambiguous, the assistant asks the user in chat.
Otherwise, records are written into a copy of the original workbook, carrying
template styles and row formulas forward. The original upload is never
overwritten.

## Runtime providers

- `openai_api_key`
- `claude_api_key`
- `openai_signin_codex`
- `qwen3_vl_ollama`

All providers receive DOM page context by default and screenshots only during
visual fallback. Attached images remain available to supported providers.
Qwen3-VL uses Ollama's native vision and structured-output APIs, with guided
model download, adaptive context sizing, and memory-error fallback.

Credentials stay in `server/.env` or the gitignored
`server/.runtime-secrets.json`. Provider settings and sign-in controls live in
the model popover.

## Architecture

```text
Side panel chat
  -> content scripts read visible DOM context in every accessible frame
  -> local Express backend inspects files and calls the selected model
  -> backend validates proposed actions and file-output plans
  -> content scripts execute validated DOM actions
  -> background worker captures/acts on screenshots only as fallback
  -> side panel observes the new state and continues until done
```

Important files:

- `extension/sidepanel.html`, `sidepanel.css`, `sidepanel.js`: chat UI.
- `extension/content.js`: DOM snapshots, targeted reads, and verified DOM actions.
- `extension/background.js`: frame routing, screenshot capture, and coordinate fallback.
- `server/index.js`: settings, providers, prompts, validation, and API routes.
- `server/file-utils.js`: Office/PDF inspection and XLSX updates.

## Safety boundaries

- Never type into password, OTP, payment-card, PIN, token, or secret fields.
- Block payment, purchase, financial transfer, crypto transfer, account
  deletion, and destructive delete/remove actions.
- Run task-required ordinary submit/search/find actions automatically without
  asking for approval, unless the user explicitly prohibits submission.
- Validate screenshot coordinates against the current image and inspect the
  target through Chrome DevTools Protocol before acting.
- Validate opaque DOM targets against their originating frame and snapshot
  before reading or acting.
- Replace and verify ordinary text-field contents before optionally submitting
  with Enter, and stop repeated identical typing actions across agent steps.
- Do not hardcode, expose, or commit credentials.

## Validation

Run:

```text
cd server
npm test
npm run check
```

Also syntax-check the three extension scripts and visually inspect the panel at
side-panel width with the model popover, attachments, long messages, error
states, and keyboard navigation.
