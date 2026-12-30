// PREVIEW ONLY: flip through ten layouts for Today with ?look=1 to 10. Delete with looks.css once Emmett picks.
const LOOKS = ["The one you liked", "Flipped", "Wide scoreboard", "Star on the left", "Three columns", "Giant score", "News at the bottom", "News on top", "Slim draft bar", "Two big halves", "Stacked score"];
const looks = { at: Number(new URLSearchParams(location.search).get("look")) || 0 };
function wearLook() {
  const board = document.querySelector(".tiles-board");
  if (board && (board.dataset.look || "0") !== String(looks.at)) looks.at ? (board.dataset.look = looks.at) : delete board.dataset.look;
  const box = $("looks");
  if (box) { box.hidden = !board; box.style.display = board ? "" : "none"; box.querySelector("span").textContent = `${looks.at ? `${looks.at}. ` : ""}${LOOKS[looks.at]}`; }
}
if (!location.search.includes("clean")) {
  document.body.insertAdjacentHTML("beforeend", `<div id="looks" role="group" aria-label="Layouts"><button type="button" class="plain" data-way="-1" aria-label="Layout before">&larr;</button><span role="status"></span><button type="button" class="plain" data-way="1" aria-label="Next layout">&rarr;</button></div>`);
  $("looks").onclick = (e) => { const b = e.target.closest("[data-way]"); if (b) { looks.at = (looks.at + Number(b.dataset.way) + LOOKS.length) % LOOKS.length; wearLook(); } };
}
new MutationObserver(wearLook).observe($("app"), { childList: true });
wearLook();
