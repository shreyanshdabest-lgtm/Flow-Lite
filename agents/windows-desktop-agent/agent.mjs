#!/usr/bin/env node
/**
 * FlowLite Optional Local Windows Desktop Automation Agent
 * Lightweight standalone Node.js 22+ process (no external dependencies, no GPU required).
 *
 * Connects outbound over WebSocket to FlowLite's /ws/desktop endpoint using a pairing token.
 * Enforces strict local app/folder allowlists, confirmation gates, timeouts, and Pause/Stop controls.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const configPath = process.env.FLOWLITE_AGENT_CONFIG || path.join(process.cwd(), 'agent.config.json');
if (!fs.existsSync(configPath)) {
  console.error(
    `[FlowLite Agent] Missing config file at ${configPath}. Copy agent.config.example.json to agent.config.json and set serverUrl + pairingToken.`
  );
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const serverUrl = String(config.serverUrl || 'ws://127.0.0.1:3000/ws/desktop');
const pairingToken = String(process.env.FLOWLITE_PAIRING_TOKEN || config.pairingToken || '').trim();
const localFolderRoots = (Array.isArray(config.allowedFolderRoots) ? config.allowedFolderRoots : [
  path.join(os.homedir(), 'Documents'),
  path.join(os.homedir(), 'Downloads'),
]).map((r) => path.resolve(r));
const localAppAllowlist = (Array.isArray(config.allowedApps) ? config.allowedApps : [
  'notepad.exe',
  'calc.exe',
  'explorer.exe',
]).map((a) => String(a).trim().toLowerCase());

if (!pairingToken) {
  console.error('[FlowLite Agent] pairingToken is required (generate one on FlowLite > Desktop Agent).');
  process.exit(1);
}

let paused = false;
let stopped = false;

function resolveConfinedPath(requested) {
  const cleaned = String(requested || '').trim();
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Invalid file path.');
  }
  const homeRelative = path.resolve(os.homedir(), cleaned);
  const direct = path.isAbsolute(cleaned) ? path.resolve(cleaned) : homeRelative;

  const isInside = localFolderRoots.some((root) => {
    const normalizedRoot = root.endsWith(path.sep) ? root : root + path.sep;
    return direct === root || direct.startsWith(normalizedRoot);
  });
  if (!isInside) {
    throw new Error(`Path "${requested}" is outside local allowedFolderRoots.`);
  }
  return direct;
}

function isAllowedApp(appName, serverAllowlist) {
  const norm = path.basename(String(appName || '')).toLowerCase();
  const effective = new Set([
    ...localAppAllowlist,
    ...(Array.isArray(serverAllowlist) ? serverAllowlist.map((a) => path.basename(String(a)).toLowerCase()) : []),
  ]);
  return Boolean(norm && effective.has(norm));
}

async function runWindowsAction(msg) {
  if (stopped) return { ok: false, message: 'Agent is stopped by user kill switch.' };
  if (paused) return { ok: false, message: 'Agent is paused by user.' };

  const { actionType, target, params = {}, confirmed, appAllowlist } = msg;

  // Enforce local safety confirmation on sensitive operations
  if ((actionType === 'mouse_keyboard' || actionType === 'file_delete' || actionType === 'screenshot') && !confirmed) {
    return { ok: false, message: `Local safety gate blocked "${actionType}" — explicit confirmation required.` };
  }

  switch (actionType) {
    case 'open_app': {
      if (process.platform !== 'win32') {
        return { ok: false, message: `open_app requires Windows (current host: ${process.platform}).` };
      }
      if (!isAllowedApp(target, appAllowlist)) {
        return { ok: false, message: `App "${target}" is not in the local allowedApps list.` };
      }
      const args = String(params.arguments || '')
        .split(/\s+/)
        .filter(Boolean);
      await execFileAsync(target, args, { shell: false, windowsHide: false, timeout: 5000 });
      return { ok: true, message: `Launched approved app "${target}".` };
    }

    case 'window_action': {
      if (process.platform !== 'win32') {
        return { ok: false, message: `window_action requires Windows (current host: ${process.platform}).` };
      }
      const titleMatch = String(target || '').replace(/['`$]/g, '').slice(0, 64);
      const op = String(params.operation || 'focus');
      const swCode = op === 'minimize' ? 6 : op === 'maximize' ? 3 : op === 'restore' ? 9 : 5;
      const psScript = [
        '$p = Get-Process | Where-Object { $_.MainWindowTitle -like "*' + titleMatch + '*" } | Select-Object -First 1',
        'if (-not $p) { throw "No matching window found." }',
        '$sig = \'[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);\'',
        '$w = Add-Type -MemberDefinition $sig -Name WinOps -Namespace FL -PassThru',
        `[void]$w::ShowWindowAsync($p.MainWindowHandle, ${swCode})`,
        '[void]$w::SetForegroundWindow($p.MainWindowHandle)',
        'Write-Output $p.MainWindowTitle',
      ].join('; ');
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        shell: false,
        windowsHide: true,
        timeout: 6000,
      });
      return { ok: true, message: `Window "${stdout.trim()}" updated (${op}).` };
    }

    case 'file_read': {
      const resolved = resolveConfinedPath(target);
      const op = String(params.operation || 'list');
      if (op === 'list' || fs.statSync(resolved).isDirectory()) {
        const entries = fs.readdirSync(resolved, { withFileTypes: true }).slice(0, 100).map((e) => ({
          name: e.name,
          isDirectory: e.isDirectory(),
        }));
        return { ok: true, message: `Listed ${entries.length} item(s).`, data: { path: resolved, entries } };
      }
      const text = fs.readFileSync(resolved, 'utf8').slice(0, 32768);
      return { ok: true, message: `Read ${text.length} chars.`, data: { path: resolved, content: text } };
    }

    case 'file_organize': {
      const src = resolveConfinedPath(target);
      const op = String(params.operation || 'move');
      if (op === 'organize') {
        const files = fs.readdirSync(src, { withFileTypes: true }).filter((e) => e.isFile());
        let moved = 0;
        for (const f of files) {
          const ext = path.extname(f.name).replace('.', '').toLowerCase() || 'other';
          const destDir = path.join(src, ext);
          fs.mkdirSync(destDir, { recursive: true });
          const destFile = path.join(destDir, f.name);
          if (!fs.existsSync(destFile)) {
            fs.renameSync(path.join(src, f.name), destFile);
            moved++;
          }
        }
        return { ok: true, message: `Organized ${moved} file(s) by extension.` };
      }
      const dest = resolveConfinedPath(String(params.destinationPath || ''));
      if (fs.existsSync(dest)) {
        return { ok: false, message: 'Destination already exists; refusing silent overwrite.' };
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(src, dest);
      return { ok: true, message: `Moved file to "${dest}".` };
    }

    case 'screenshot': {
      if (process.platform !== 'win32') {
        return { ok: false, message: `screenshot requires Windows (current host: ${process.platform}).` };
      }
      const outDir = localFolderRoots[0];
      const safeLabel = String(params.label || 'capture').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'capture';
      const outFile = path.join(outDir, `flowlite-${safeLabel}-${Date.now()}.png`);
      const psScript = [
        'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
        '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
        '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
        '$g = [System.Drawing.Graphics]::FromImage($bmp)',
        '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)',
        `$bmp.Save('${outFile.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
        '$g.Dispose(); $bmp.Dispose()',
        `Write-Output '${outFile.replace(/'/g, "''")}'`,
      ].join('; ');
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        shell: false,
        windowsHide: true,
        timeout: 8000,
      });
      return { ok: true, message: `Authorized screenshot saved to ${outFile}.`, data: { filePath: outFile } };
    }

    case 'mouse_keyboard': {
      if (process.platform !== 'win32') {
        return { ok: false, message: `mouse_keyboard requires Windows (current host: ${process.platform}).` };
      }
      const inputType = String(target || 'type');
      const val = String(params.value || '');
      if (inputType === 'type') {
        const safeText = val.replace(/['`$]/g, '').slice(0, 200);
        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${safeText}')`,
          ],
          { shell: false, windowsHide: true, timeout: 5000 }
        );
        return { ok: true, message: `Sent approved keyboard text (${safeText.length} chars).` };
      }
      return { ok: false, message: `Input type "${inputType}" is not enabled in the lightweight agent yet.` };
    }

    default:
      return { ok: false, message: `Unsupported desktop action "${actionType}".` };
  }
}

function connect() {
  const sep = serverUrl.includes('?') ? '&' : '?';
  const wsUrl = `${serverUrl}${sep}token=${encodeURIComponent(pairingToken)}`;
  console.log(`[FlowLite Agent] Connecting to ${serverUrl} (${process.platform})...`);

  const ws = new WebSocket(wsUrl);
  let hb = null;

  ws.addEventListener('open', () => {
    console.log('[FlowLite Agent] Connected and authenticated.');
    ws.send(
      JSON.stringify({
        type: 'hello',
        platform: process.platform,
        version: '1.0.0',
        hostname: os.hostname(),
      })
    );
    hb = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'heartbeat' }));
      }
    }, 15000);
  });

  ws.addEventListener('message', async (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === 'control') {
        if (msg.command === 'pause') paused = true;
        if (msg.command === 'resume') {
          paused = false;
          stopped = false;
        }
        if (msg.command === 'stop') stopped = true;
        console.log(`[FlowLite Agent] Control state -> paused=${paused} stopped=${stopped}`);
      } else if (msg.type === 'action:execute' && msg.requestId) {
        let result;
        try {
          result = await runWindowsAction(msg);
        } catch (err) {
          result = { ok: false, message: err instanceof Error ? err.message : String(err) };
        }
        ws.send(JSON.stringify({ type: 'action:result', requestId: msg.requestId, ...result }));
      }
    } catch (err) {
      console.error('[FlowLite Agent] Frame error:', err);
    }
  });

  ws.addEventListener('close', (ev) => {
    if (hb) clearInterval(hb);
    console.log(`[FlowLite Agent] Disconnected (code=${ev.code} reason=${ev.reason || 'none'}). Retrying in 5s...`);
    setTimeout(connect, 5000);
  });

  ws.addEventListener('error', () => {
    // close handler triggers reconnect
  });
}

connect();
