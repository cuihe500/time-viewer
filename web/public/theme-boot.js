(function () {
  try {
    var raw = window.localStorage.getItem("timeviewer.theme_boot");
    var parsed = raw ? JSON.parse(raw) : null;
    var style = parsed && (parsed.style === "coral" || parsed.style === "terrazzo") ? parsed.style : "skylight";
    document.documentElement.dataset.style = style;
    if (!parsed) return;
    var mode = typeof parsed.mode === "string" ? parsed.mode : "";
    var resolved = parsed.resolved === "dark" ? "dark" : "light";
    if (mode === "system" && window.matchMedia) {
      resolved = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } else if (mode === "dark" || mode === "light") {
      resolved = mode;
    }
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
  } catch (_err) {
    // Ignore storage or matchMedia errors during early boot
  }
})();
