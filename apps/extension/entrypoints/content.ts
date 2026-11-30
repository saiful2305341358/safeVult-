// Content script (TRD §5.1, §10). Top frame only, isolated world. Placeholder until plan
// steps 3.22–3.26 add form detection, autofill, and the save banner. Logs nothing.
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  allFrames: false,
  world: 'ISOLATED',
  main() {
    // Intentionally empty in the skeleton.
  },
});
