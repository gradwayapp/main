// Applies the saved Insights theme before the page draws (no flash of the wrong theme).
try { if (JSON.parse(localStorage.getItem("gradway.insightsTheme")) === "dark") document.documentElement.dataset.theme = "dark"; } catch (e) {}
