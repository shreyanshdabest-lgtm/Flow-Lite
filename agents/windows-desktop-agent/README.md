# FlowLite Windows Desktop Automation Agent

An optional, standalone Node.js 22+ client process that connects your local Windows PC to FlowLite over an authenticated WebSocket (`/ws/desktop`). Designed to stay lightweight on Windows PCs with 8 GB RAM and no GPU.

## Security Model
- **Token-Authenticated**: FlowLite stores only the SHA-256 hash of your pairing token in SQLite. Never commit or paste pairing tokens into workflow JSON.
- **Dual Allowlists**: Applications and folders must pass both FlowLite's server-side allowlist and this agent's local `agent.config.json` allowlist.
- **No Unrestricted Shell**: Commands run with `shell: false` via `execFile`.
- **Confirmation Gates**: Keyboard/mouse input, file deletion, and screenshots require explicit confirmation.
- **Kill Switch**: Use **Pause** or **Stop** inside FlowLite's Desktop Agent page to immediately halt actions.

## Setup on Windows
1. Install Node.js 22 LTS or newer (no `npm install` needed — zero external dependencies).
2. Open FlowLite → **Desktop Agent**, enable the agent, configure permissions and allowlists, and click **Generate Pairing Token**.
3. Copy `agent.config.example.json` to `agent.config.json` and paste your `serverUrl` (use `wss://...` for remote hosts) and `pairingToken`.
4. Run:
   ```powershell
   node agent.mjs
   ```
   Or supply the token via environment variable:
   ```powershell
   $env:FLOWLITE_PAIRING_TOKEN="fld_..."
   node agent.mjs
   ```

## Limitations
- Linux/macOS hosts cannot execute Windows GUI actions (`open_app`, `window_action`, `mouse_keyboard`, `screenshot`); FlowLite honestly reports `Disconnected` until a Windows agent connects.
- Click coordinates and hotkeys are intentionally disabled in this initial lightweight release; approved text typing via `SendKeys` is supported when explicitly confirmed.
