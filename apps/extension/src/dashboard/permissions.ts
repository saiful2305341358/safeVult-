/** D18 → Permissions: text copied from TRD §5.2 (a test compares it with the doc). */
export const PERMISSIONS: readonly { name: string; why: string }[] = [
  {
    name: 'storage',
    why: 'Settings, sign-in token, encrypted vault cache (session-only), local cookie history.',
  },
  {
    name: 'cookies',
    why: 'Read cookie *metadata* for the sites you visit (values are never read into storage).',
  },
  {
    name: 'tabs',
    why: 'Know which site is open in the active tab and which tab a login form belongs to.',
  },
  { name: 'webNavigation', why: 'Detect when a page finishes loading to record the visit.' },
  {
    name: 'webRequest',
    why: 'See which other domains a page contacts (hostnames only; nothing is blocked or modified).',
  },
  { name: 'alarms', why: 'Auto-lock timer and daily history cleanup.' },
  {
    name: 'Access to all sites',
    why: 'Fill passwords on any site you save and read cookies for any site you visit — the same access every password manager extension needs.',
  },
];
