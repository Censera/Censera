const CFG = {
  maxLevel: 20,
  size: (level) => level + 2,

  patternSizes: [4, 5, 9, 11, 13, 14, 16],
  patternSize: (level) => CFG.patternSizes[level] ?? Math.round(2 * level + 4),

  flashMs: 1500,
  startDelayMs: 600,
  correctMs: 400,
  wrongMs: 400,
  fadeMs: 350,
  betweenMs: 900,
  bootMs: 1200,
  spinnerDelayMs: 200,
};

const $ = (id) => document.getElementById(id);
const board = $("board");

const S = {
  phase: "ready",
  level: 0,
  sequence: [],
  index: 0,
  tiles: [],
  timers: new Set(),
  round: 0,
  startedAt: 0,
  elapsed: 0,
  timerInterval: null,
};

function later(fn, ms) {
  const id = setTimeout(() => {
    S.timers.delete(id);
    fn();
  }, ms);

  S.timers.add(id);
  return id;
}

function stopTimers() {
  for (const id of S.timers) clearTimeout(id);
  S.timers.clear();
}

function render() {
  $("sLvl").textContent = S.level;
  $("sFound").textContent = S.index;
  $("sTotal").textContent = S.sequence.length || CFG.patternSize(S.level);

  $("lock").hidden = S.phase !== "ready";
  $("restart").disabled = S.phase === "ready";

  $("restart").classList.toggle(
    "alert",
    S.phase === "won" || S.phase === "over",
  );
}

function buildBoard(size) {
  board.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  board.style.gridTemplateRows = `repeat(${size}, 1fr)`;

  const t = Math.min(1, Math.max(0, Math.log(size / 2) / Math.log(4)));

  board.style.setProperty("--tg", `${(12 - 10 * t).toFixed(2)}px`);
  board.style.setProperty("--tr", `${(14 * (1 - t)).toFixed(2)}px`);
  board.style.setProperty("--tl", `${(3 * (1 - t)).toFixed(2)}px`);

  board.replaceChildren();
  S.tiles = [];

  for (let i = 0; i < size * size; i++) {
    const tile = document.createElement("button");

    tile.className = "tile";
    tile.type = "button";
    tile.setAttribute("aria-label", `Tile ${i + 1}`);

    tile.addEventListener("click", () => pick(i));

    board.appendChild(tile);
    S.tiles.push(tile);
  }
}

function shuffledCells(total, count) {
  const cells = Array.from({ length: total }, (_, i) => i);

  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }

  return cells.slice(0, count);
}

function showSequence(round) {
  let elapsed = CFG.startDelayMs;

  for (const cell of S.sequence) {
    later(() => {
      if (S.round === round) S.tiles[cell].classList.add("on");
    }, elapsed);

    later(() => {
      if (S.round === round) S.tiles[cell].classList.remove("on");
    }, elapsed + CFG.flashMs);

    elapsed += CFG.flashMs;
  }

  later(() => {
    if (S.round !== round) return;

    S.phase = "pick";
    render();
  }, elapsed);
}

function startLevel() {
  stopTimers();
  S.round++;

  const size = CFG.size(S.level);
  const count = Math.min(size * size, CFG.patternSize(S.level));

  buildBoard(size);

  S.sequence = shuffledCells(size * size, count);
  S.index = 0;
  S.phase = "show";

  render();
  showSequence(S.round);
}

function clearFeedback(tile, feedback) {
  tile.classList.add("fade");
  tile.classList.remove(feedback);

  setTimeout(() => tile.classList.remove("fade"), CFG.fadeMs);
}

function replaySequence() {
  stopTimers();
  S.round++;

  S.index = 0;
  S.phase = "show";

  for (const tile of S.tiles) {
    tile.classList.remove("on", "correct", "miss", "fade");
  }

  render();
  showSequence(S.round);
}

function pick(cell) {
  if (S.phase !== "pick") return;

  const tile = S.tiles[cell];
  const expected = S.sequence[S.index];

  if (cell !== expected) {
    S.phase = "wrong";
    tile.classList.add("miss");
  
    board.classList.remove("shake");
    void board.offsetWidth;
    board.classList.add("shake");
  
    later(() => {
      clearFeedback(tile, "miss");
  
      later(() => {
        replaySequence();
      }, CFG.fadeMs);
    }, CFG.wrongMs);
  
    return;
  }

  S.index++;
  tile.classList.add("correct");

  render();

  setTimeout(() => clearFeedback(tile, "correct"), CFG.correctMs);

  if (S.index === S.sequence.length) passLevel();
}

function passLevel() {
  stopTimers();

  if (S.level >= CFG.maxLevel) {
    S.phase = "won";
    stopTimer();
    render();
    return;
  }

  S.phase = "between";
  render();

  later(() => {
    S.level++;
    startLevel();
  }, CFG.betweenMs);
}

function newGame() {
  stopTimers();
  startTimer();

  S.level = Number($("selLevel").value) || 0;
  startLevel();
}

function updateTimer() {
  const elapsed = S.elapsed + (S.startedAt ? Date.now() - S.startedAt : 0);

  const seconds = Math.floor(elapsed / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;

  const timer = $("timer");

  timer.textContent = `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;

  timer.classList.toggle("warning", seconds >= 300 && seconds < 600);
  timer.classList.toggle("danger", seconds >= 600);
}

function startTimer() {
  stopTimer();

  S.elapsed = 0;
  S.startedAt = Date.now();

  updateTimer();
  S.timerInterval = setInterval(updateTimer, 250);
}

function stopTimer() {
  if (S.startedAt) {
    S.elapsed += Date.now() - S.startedAt;
    S.startedAt = 0;
  }

  clearInterval(S.timerInterval);
  S.timerInterval = null;

  updateTimer();
}

function boot() {
  const spinner = setTimeout(
    () => ($("boot").hidden = false),
    CFG.spinnerDelayMs,
  );

  const fonts = document.fonts ? document.fonts.ready : Promise.resolve();

  const cap = new Promise((resolve) => {
    setTimeout(resolve, CFG.bootMs);
  });

  Promise.race([fonts, cap]).then(() => {
    clearTimeout(spinner);
    $("boot").hidden = true;
    $("intro").hidden = false;
  });
}

$("start").addEventListener("click", newGame);
$("restart").addEventListener("click", newGame);

$("sMax").textContent = CFG.maxLevel;

for (let level = 0; level <= CFG.maxLevel; level++) {
  $("selLevel").add(new Option(level, level));
}

$("selLevel").value = "0";

buildBoard(CFG.size(0));
render();
boot();
