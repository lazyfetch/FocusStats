// Runs before first paint so the saved theme never flashes. Dark is the default.
try {
  document.documentElement.dataset.theme =
    localStorage.getItem("focusstats-theme") === "light" ? "light" : "dark";
} catch {
  document.documentElement.dataset.theme = "dark";
}
