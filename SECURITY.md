# Security Policy

## Supported Versions

Awesome Canvas is in active development. Security fixes are accepted for the
`main` branch and the latest tagged release. Older versions may be handled on a
best-effort basis.

## Reporting a Vulnerability

Please do not open a public issue with exploit details, credentials, private
API keys, proof-of-concept code, or screenshots that reveal sensitive data.

Preferred reporting channels:

1. Use GitHub private vulnerability reporting or a GitHub Security Advisory for
   this repository, if available.
2. If a private GitHub report is not available, email `1844025705@qq.com` with
   the subject `[awesome-canvas security]`.
3. If neither private channel is available, open a public issue that asks for a
   private contact channel and does not include technical exploit details.

Please include:

- Affected version, commit, branch, or deployment mode.
- Clear reproduction steps.
- Impact and attack scenario.
- Any relevant logs, screenshots, or proof of concept, with secrets removed.
- Whether the issue affects local-only usage, hosted deployments, browser
  storage, WebDAV sync, custom model scripts, `canvas-mcp` gateway, or
  `canvas-proxy` forwarding behavior.

## Security Model & Scope

### Local-first architecture & no third-party node plugin marketplace

Awesome Canvas is a local-first single-user studio. The local `canvas-mcp`
gateway stores projects and assets on disk under `Assets/` by default. Model
provider settings, including API keys, are stored in the browser. The app sends
model requests to user-configured providers.

External agents integrate through standard MCP. The app does **not** load
third-party remote canvas node plugins.

### Custom model call scripts (`model-plugin.ts`)

Users may author custom JavaScript model adapter scripts in provider channel
settings to adapt non-standard model APIs. By design, custom scripts execute in
the page context with access to locally stored data (including API keys).

- Only author or import custom model scripts from sources you trust.
- Importing a settings JSON containing custom scripts requires explicit user
  confirmation before any configuration is persisted.
- Reports that a *user-approved* malicious custom script can read page data or
  API keys are **out of scope** (documented trust boundary).
- Reports **in scope** include: executing custom scripts from an imported file
  without user confirmation, XSS, or arbitrary code execution via canvas/asset
  imports.

### Local MCP gateway (`canvas-mcp`) & CORS proxy (`canvas-proxy`)

- `canvas-mcp` binds strictly to `127.0.0.1`, enforces an explicit CORS &
  WebSocket `Origin` allowlist (`http://localhost:3000`, `http://127.0.0.1:3000`,
  plus user-configured `origins` / `CANVAS_ALLOWED_ORIGINS`), never
  auto-whitelists unknown origins, and authenticates API/WebSocket clients with
  constant-time token verification.
- `canvas-proxy` binds strictly to `127.0.0.1`, enforces an `Origin` allowlist,
  optional token authentication, request body size limits, and SSRF filtering
  against loopback/private/link-local addresses (including redirect hops).

Examples of in-scope reports:

- Cross-site scripting, origin allowlist bypass, or token exfiltration in the
  web app, `canvas-mcp`, or `canvas-proxy`.
- SSRF bypass in `canvas-proxy` or unauthorized cross-origin access to local
  services.
- Exposure of locally stored API keys or synced canvas data caused by project
  code.
- Unsafe file handling, import/export behavior, or WebDAV sync behavior.
- Supply-chain issues exploitable through this repository's shipped code or
  default configuration.

Examples that are usually out of scope:

- Vulnerabilities in third-party AI providers, model APIs, hosting platforms,
  or browser extensions outside this repository.
- Compromise of a user's own API key outside the app.
- Denial-of-service reports that require unrealistic traffic volume or physical
  access to the user's device.
- Missing security headers without a demonstrated exploit path.
- Social engineering, phishing, spam, or account recovery requests.
- Dependency reports without a practical impact on this project.

## Disclosure

The maintainers aim to acknowledge valid reports within 7 days and coordinate a
fix before public disclosure. Response and fix timelines are best effort for
this community project.

Please allow time for investigation and remediation before publishing details.
Credit will be given on request unless you prefer to remain anonymous.
