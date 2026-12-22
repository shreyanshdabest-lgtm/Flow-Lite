import fs from 'node:fs';
import path from 'node:path';
import type { InstalledPlugin, NodeDefinition, PluginManifest } from '../shared/types';
import { getPluginState, savePluginState } from './db';

const PLUGINS_DIR = path.resolve(process.cwd(), 'plugins');

export function validatePluginManifest(raw: unknown): PluginManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Plugin manifest must be a JSON object');
  }
  const m = raw as Record<string, unknown>;
  const requiredStrings = ['id', 'name', 'version', 'author', 'description', 'entryPoint'];
  for (const field of requiredStrings) {
    if (typeof m[field] !== 'string' || !String(m[field]).trim()) {
      throw new Error(`Plugin manifest missing required string field "${field}"`);
    }
  }
  if (!Array.isArray(m.permissions)) {
    throw new Error('Plugin manifest must declare a "permissions" array');
  }
  if (!Array.isArray(m.nodeTypes)) {
    throw new Error('Plugin manifest must declare a "nodeTypes" array');
  }
  return {
    id: String(m.id),
    name: String(m.name),
    version: String(m.version),
    author: String(m.author),
    description: String(m.description),
    entryPoint: String(m.entryPoint),
    permissions: m.permissions.map(String),
    nodeTypes: m.nodeTypes as NodeDefinition[],
  };
}

export function discoverPlugins(): InstalledPlugin[] {
  if (!fs.existsSync(PLUGINS_DIR)) return [];
  const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true });
  const results: InstalledPlugin[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(PLUGINS_DIR, entry.name, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const manifest = validatePluginManifest(raw);
      const state = getPluginState(manifest.id);
      results.push({
        id: manifest.id,
        manifest,
        installed: state?.installed ?? false,
        enabled: state?.enabled ?? false,
        consentGranted: state?.consentGranted ?? false,
        installedAt: state?.installedAt ?? null,
        updatedAt: state?.updatedAt ?? new Date().toISOString(),
      });
    } catch {
      // Skip malformed plugin manifests without crashing startup
    }
  }

  return results;
}

export function getEnabledPluginNodes(): NodeDefinition[] {
  return discoverPlugins()
    .filter((p) => p.installed && p.enabled && p.consentGranted)
    .flatMap((p) => p.manifest.nodeTypes);
}

export function installPlugin(id: string, consentGranted: boolean): InstalledPlugin {
  if (!consentGranted) {
    throw new Error('Explicit user consent is required to install a plugin and grant its permissions.');
  }
  const found = discoverPlugins().find((p) => p.id === id);
  if (!found) throw new Error(`Plugin "${id}" not found in plugins directory.`);
  savePluginState({ id, installed: true, enabled: true, consentGranted: true });
  return discoverPlugins().find((p) => p.id === id)!;
}

export function togglePlugin(id: string, enabled: boolean): InstalledPlugin {
  const found = discoverPlugins().find((p) => p.id === id);
  if (!found) throw new Error(`Plugin "${id}" not found.`);
  if (enabled && (!found.installed || !found.consentGranted)) {
    throw new Error('Plugin must be installed with permission consent before enabling.');
  }
  savePluginState({
    id,
    installed: found.installed,
    enabled,
    consentGranted: found.consentGranted,
  });
  return discoverPlugins().find((p) => p.id === id)!;
}

export function uninstallPlugin(id: string): InstalledPlugin {
  const found = discoverPlugins().find((p) => p.id === id);
  if (!found) throw new Error(`Plugin "${id}" not found.`);
  savePluginState({ id, installed: false, enabled: false, consentGranted: false });
  return discoverPlugins().find((p) => p.id === id)!;
}

export function executePluginNode(
  nodeType: string,
  config: Record<string, unknown>,
  input: unknown
): Record<string, unknown> {
  // Declarative sandboxed execution for the built-in example plugin
  if (nodeType === 'plugin.text_stats') {
    const raw =
      typeof config.text === 'string' && config.text.trim()
        ? config.text
        : typeof input === 'string'
        ? input
        : JSON.stringify(input ?? '');
    const words = raw.trim() ? raw.trim().split(/\s+/).length : 0;
    const lines = raw.length ? raw.split(/\r?\n/).length : 0;
    return {
      text: raw,
      characters: raw.length,
      words,
      lines,
      readingTimeSec: Math.max(1, Math.round((words / 200) * 60)),
      source: 'example-text-stats-plugin',
    };
  }
  throw new Error(`No sandboxed handler registered for plugin node "${nodeType}"`);
}
