// Runs before the page paints, so a saved theme or motion choice never flashes the wrong
// one first. A separate file because the security policy allows no inline scripts.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem("ee-theme");
    if (theme === "light" || theme === "dark") root.dataset.theme = theme;
    if (localStorage.getItem("ee-motion") === "off") root.dataset.motion = "off";
  } catch (e) {
    /* storage can be blocked (private windows); the system setting then applies */
  }
})();
