// @vitest-environment node
// Verifies the built manifest against TRD §5.1. The build runs in test/global-setup.ts.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Filesystem paths, not `new URL(..., import.meta.url)`: Vite rewrites that pattern into a
// dev-server asset URL when the WxtVitest plugin is active.
const outDir = join(import.meta.dirname, '..', '.output', 'chrome-mv3');
const manifestPath = join(outDir, 'manifest.json');

interface ContentScript {
  matches?: string[];
  run_at?: string;
  all_frames?: boolean;
  world?: string;
  js?: string[];
}

function loadManifest(): Record<string, unknown> {
  if (!existsSync(manifestPath)) {
    throw new Error('Build output missing: run `npm run build:ext` before this test.');
  }
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
}

describe('built manifest (TRD §5.1)', () => {
  const manifest = loadManifest();

  it('is MV3 with the specified identity and minimum Chrome version', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('SecureVault');
    expect(manifest.description).toBe(
      'Password manager with client-side encryption and a cookie privacy tracker.',
    );
    expect(manifest.minimum_chrome_version).toBe('120');
  });

  it('requests exactly the justified permissions (TRD §5.2) — nothing more', () => {
    expect([...(manifest.permissions as string[])].sort()).toEqual(
      ['alarms', 'cookies', 'storage', 'tabs', 'webNavigation', 'webRequest'].sort(),
    );
    expect(manifest.host_permissions).toEqual(['<all_urls>']);
    expect(manifest).not.toHaveProperty('optional_permissions');
    expect(manifest).not.toHaveProperty('optional_host_permissions');
  });

  it('sets the extension-page CSP that allows only self + WebAssembly', () => {
    expect(manifest.content_security_policy).toEqual({
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    });
  });

  it('disallows incognito', () => {
    expect(manifest.incognito).toBe('not_allowed');
  });

  it('runs one content script: http(s) pages, top frame only, isolated world, idle', () => {
    const scripts = manifest.content_scripts as ContentScript[];
    expect(scripts).toHaveLength(1);
    const [cs] = scripts;
    expect(cs?.matches).toEqual(['http://*/*', 'https://*/*']);
    expect(cs?.run_at).toBe('document_idle');
    expect(cs?.all_frames).toBe(false);
    expect(cs?.world ?? 'ISOLATED').toBe('ISOLATED');
    expect(cs?.js).toEqual(['content-scripts/content.js']);
  });

  it('wires the popup, the dashboard options page, and the service worker', () => {
    expect(manifest.action).toEqual({ default_title: 'SecureVault', default_popup: 'popup.html' });
    expect(manifest.options_ui).toEqual({ page: 'dashboard.html#/settings', open_in_tab: true });
    expect(manifest.background).toEqual({ service_worker: 'background.js' });
    for (const file of ['popup.html', 'dashboard.html', 'background.js']) {
      expect(existsSync(join(outDir, file)), file).toBe(true);
    }
  });

  it('ships 16/32/48/128 icons', () => {
    const icons = manifest.icons as Record<string, string>;
    expect(Object.keys(icons).sort()).toEqual(['128', '16', '32', '48']);
    for (const path of Object.values(icons)) {
      expect(existsSync(join(outDir, path)), path).toBe(true);
    }
  });

  it('exposes nothing to web pages or other extensions (TRD §5.1)', () => {
    for (const key of [
      'web_accessible_resources',
      'externally_connectable',
      'key',
      'update_url',
      'browser_specific_settings',
    ]) {
      expect(manifest, key).not.toHaveProperty(key);
    }
    const permissions = manifest.permissions as string[];
    expect(permissions).not.toContain('scripting');
    expect(permissions).not.toContain('declarativeNetRequest');
  });
});
