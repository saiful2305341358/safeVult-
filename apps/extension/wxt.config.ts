import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import { resolveApiBaseUrl } from './scripts/api-base-url.js';

// Manifest exactly per TRD §5.1. Permissions are justified in TRD §5.2.
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    server: { perEnvironmentStartEndDuringDev: true },
    plugins: [tailwindcss()],
  }),
  manifest: () => {
    // WXT loads apps/extension/.env into process.env before calling this function.
    // SECURITY: TRD §12.12 — fail the build unless the API is HTTPS (or localhost).
    resolveApiBaseUrl(process.env.WXT_API_BASE_URL);
    return {
      name: 'SecureVault',
      description: 'Password manager with client-side encryption and a cookie privacy tracker.',
      minimum_chrome_version: '120',
      permissions: ['storage', 'cookies', 'tabs', 'webNavigation', 'webRequest', 'alarms'],
      host_permissions: ['<all_urls>'],
      action: { default_title: 'SecureVault', default_popup: 'popup.html' },
      options_ui: { page: 'dashboard.html#/settings', open_in_tab: true },
      content_security_policy: {
        // 'wasm-unsafe-eval' is required for the Argon2id WebAssembly module (TRD §9.1).
        extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
      },
      incognito: 'not_allowed',
    };
  },
});
