// Runs before the page paints, so a saved theme or motion choice never flashes the wrong
// one first. A separate file because the security policy allows no inline scripts.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem("ee-theme");
    if (theme === "light" || theme === "dark") {
      root.dataset.theme = theme;
      // The browser bar and phone status bar follow the chosen theme, not the system one.
      // Same colours as fx.js THEME_COLOR.
      var colour = theme === "dark" ? "#19212c" : "#fbfcfd";
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) metas[i].setAttribute("content", colour);
    }
    if (localStorage.getItem("ee-motion") === "off") root.dataset.motion = "off";
  } catch (e) {
    /* storage can be blocked (private windows); the system setting then applies */
  }
})();
