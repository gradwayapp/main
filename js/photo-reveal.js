// Shows each [data-photo] figure once its image loads, and removes it if the image fails.
// (Instead of inline onload/onerror, which the Content Security Policy blocks.)
for (const img of document.querySelectorAll("[data-photo] img")) {
  const box = img.closest("[data-photo]");
  const show = () => { box.hidden = false; }, drop = () => box.remove();
  if (img.complete) (img.naturalWidth ? show : drop)();
  else { img.addEventListener("load", show, { once: true }); img.addEventListener("error", drop, { once: true }); }
}
