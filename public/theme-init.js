(function () {
  try {
    var allowed = { noir: "dark", paper: "light", slate: "dark", sepia: "dark", system: "light dark" };
    var saved = localStorage.getItem("scorethis:theme");
    var theme = saved && Object.prototype.hasOwnProperty.call(allowed, saved) ? saved : "noir";
    var scheme = allowed[theme];
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", scheme);
    document.documentElement.setAttribute("data-theme", theme);
  } catch (_) {
    document.documentElement.setAttribute("data-theme", "noir");
  }
})();
