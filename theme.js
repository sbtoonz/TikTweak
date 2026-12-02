// theme.js — Shared theme engine for all OBS overlay widgets
// Include AFTER config.js: <script src="config.js"></script><script src="theme.js"></script>
(function() {
  var config = window.OVERLAY_CONFIG || {};
  var t = config.theme || {};
  var root = document.documentElement.style;

  // Apply CSS custom properties from config
  var vars = {
    '--neon': t.colorPrimary,
    '--neon-bright': t.colorPrimaryBright,
    '--neon-dim': t.colorPrimaryDim,
    '--accent': t.colorAccent,
    '--gold': t.colorGold,
    '--green': t.colorGreen,
    '--text': t.colorText,
    '--bg': t.colorBg
  };
  for (var k in vars) { if (vars[k]) root.setProperty(k, vars[k]); }

  // Font vars
  if (t.fontHeading) root.setProperty('--font-heading', "'" + t.fontHeading + "', sans-serif");
  if (t.fontBody)    root.setProperty('--font-body', "'" + t.fontBody + "', sans-serif");
  if (t.fontMono)    root.setProperty('--font-mono', "'" + t.fontMono + "', monospace");

  // Expose for JS access (moment-notify tier colors, etc.)
  window.THEME = t;
  window.WIDGET_CONFIG = config.widgets || {};
  window.__bridgePort = config.bridgePort || 8765;
})();
