// Applies a saved light or dark choice before the first paint, so the page never flashes the
// other theme, and colours the browser bar to match. A file (not inline) because the Content
// Security Policy allows only 'self' scripts. The key and colours match THEME_KEY and
// THEME_COLORS in src/lib/theme.ts.
try {
  var theme = window.localStorage.getItem("buddy-theme");
  if (theme === "light" || theme === "dark") {
    document.documentElement.setAttribute("data-theme", theme);
    var color = theme === "dark" ? "#0c1311" : "#f4f6f5";
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) metas[i].setAttribute("content", color);
  }
} catch (e) {
  // Storage blocked: the device's setting applies.
}
