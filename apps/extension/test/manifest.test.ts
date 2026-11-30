// @vitest-environment node
// Verifies the built manifest against TRD §5.1. The build runs in test/global-setup.ts.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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

describe('build output (plan 3.8)', () => {
  const out = outDir;

  it('the dev-only component gallery is not in the production build', () => {
    const files = readdirSync(out, { recursive: true })
      .map(String)
      .filter((f) => /\.(js|html|css)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(join(out, f), 'utf8');
      expect(text, f).not.toContain('Component gallery');
      expect(text, f).not.toContain('ComponentGallery');
    }
  });

  it('carries nothing from the E2E harness (no test API URL; no test-only hooks exist)', () => {
    // 4.5 drives the idle lock from the harness (CDP into the service worker), so the extension
    // ships no test hook; this guards against the E2E build settings leaking into production.
    const files = readdirSync(out, { recursive: true })
      .map(String)
      .filter((f) => /\.(js|html)$/.test(f));
    for (const f of files) {
      const text = readFileSync(join(out, f), 'utf8');
      expect(text, f).not.toContain('localhost:8081');
      expect(text, f).not.toMatch(/__sv_?test|e2e-hook/i);
    }
  });

  it('pages load the external theme bootstrap before the app and contain no inline scripts', () => {
    for (const page of ['popup.html', 'dashboard.html']) {
      const html = readFileSync(join(out, page), 'utf8');
      const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
      expect(scripts[0]?.[0]).toContain('src="/theme-boot.js"');
      for (const s of scripts) expect(s[1]?.trim(), page).toBe('');
    }
    expect(readFileSync(join(out, 'theme-boot.js'), 'utf8')).toContain(
      "localStorage.getItem('sv.theme')",
    );
  });
});
