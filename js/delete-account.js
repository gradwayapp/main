// Delete a Rewards account (delete-account.html): email code, then confirm.
const base = String(window.GRADWAY_CONFIG?.insightsEndpoint || "").replace(/\/$/, "");
const $ = id => document.getElementById(id);
let email = "";
const say = (el, text, bad = true) => { el.textContent = text; el.classList.toggle("bad", bad); el.hidden = !text; };
async function post(path, body) {
  const response = await fetch(`${base}/rewards${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Something went wrong. Try again, or write to oaklandsoftwareco@gmail.com.");
  return result;
}
$("start").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.target.querySelector("button");
  email = $("email").value.trim().toLowerCase();
  button.disabled = true; say($("start-msg"), "");
  try {
    const result = await post("/delete/start", { email });
    $("start").hidden = true; $("confirm").hidden = false;
    if (result.testCode) say($("sent-msg"), `Test mode: your code is ${result.testCode}.`, false);
    $("code").focus();
  } catch (error) { say($("start-msg"), error.message); }
  button.disabled = false;
});
$("confirm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true; say($("confirm-msg"), "");
  try {
    await post("/delete/confirm", { email, code: $("code").value });
    $("confirm").hidden = true; $("done").hidden = false;
  } catch (error) { say($("confirm-msg"), error.message); }
  button.disabled = false;
});
$("again").addEventListener("click", () => { $("confirm").hidden = true; $("start").hidden = false; $("code").value = ""; $("email").focus(); });
