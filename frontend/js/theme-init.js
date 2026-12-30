(function () {
  try {
    var saved = localStorage.getItem("clipvault_theme") || "system";
    var dark =
      saved === "dark" ||
      (saved === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) {
      document.documentElement.setAttribute("data-theme", "dark");
      var m = document.getElementById("metaThemeColor");
      if (m) m.setAttribute("content", "#090E1A");
    }
  } catch (e) {}
})();
