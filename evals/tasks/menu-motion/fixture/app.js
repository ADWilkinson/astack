const $ = id => document.getElementById(id);
const show = (el, on) => { el.hidden = !on; };

$("account").onclick = () => {
  const open = $("menu").hidden;
  show($("menu"), open);
  $("account").setAttribute("aria-expanded", String(open));
};
const sheet = on => { show($("sheet"), on); show($("shade"), on); if (on) $("apply").focus(); else $("filter").focus(); };
$("filter").onclick = () => sheet(true);
$("apply").onclick = () => sheet(false);
$("shade").onclick = () => sheet(false);
$("save").onclick = () => { $("saved").textContent = "Saved"; };

addEventListener("keydown", e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const open = $("palette").hidden;
    show($("palette"), open);
    if (open) $("command").focus();
  }
  if (e.key === "Escape") {
    if (!$("menu").hidden) $("account").click();
    show($("palette"), false);
    if (!$("sheet").hidden) sheet(false);
  }
});
