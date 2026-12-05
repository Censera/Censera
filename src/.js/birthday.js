{
  const toast = document.createElement("div");
  toast.textContent = "its my birthday 😃";
  toast.style.cssText =
    "position:fixed;left:50%;bottom:calc(1.5rem + env(safe-area-inset-bottom,0px));z-index:10000;" +
    "padding:.3rem 1rem;border-radius:999px;background:var(--bg,#222);color:var(--fg,#eee);" +
    "font:inherit;box-shadow:0 6px 24px rgba(0,0,0,.35);" +
    "cursor:pointer;opacity:0;transform:translate(-50%,1rem);transition:opacity .4s,transform .4s";
  document.body.append(toast);

  const show = () => {
    toast.style.opacity = 1;
    toast.style.transform = "translate(-50%,0)";
  };
  const hide = () => {
    toast.style.opacity = 0;
    toast.style.transform = "translate(-50%,1rem)";
    setTimeout(() => toast.remove(), 400);
  };
  requestAnimationFrame(() => requestAnimationFrame(show));
  toast.onclick = hide;
  setTimeout(hide, 5000);
}

if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9999";
  document.body.append(canvas);

  const ctx = canvas.getContext("2d");
  const dpr = devicePixelRatio || 1;
  const W = (canvas.width = innerWidth * dpr);
  const H = (canvas.height = innerHeight * dpr);
  const rnd = (a, b) => a + Math.random() * (b - a);

  const piece = (x, y, angle, speed) => ({
    x,
    y,
    vx: Math.cos(angle) * speed * dpr,
    vy: Math.sin(angle) * speed * dpr,
    w: rnd(7, 13) * dpr,
    h: rnd(4, 8) * dpr,
    rot: rnd(0, 6.28),
    vr: rnd(-0.25, 0.25),
    flip: rnd(0, 6.28),
    vf: rnd(0.1, 0.3),
    color: `hsl(${rnd(0, 360)} 90% 60%)`,
    round: Math.random() < 0.25,
    life: 0,
    ttl: rnd(160, 260),
  });

  const pieces = [];

  // Two cannons from the bottom corners.
  for (let i = 0; i < 100; i++) {
    const up = rnd(-1.35, -1.0); // up and to the right (y points down)
    pieces.push(piece(0, H, up, rnd(14, 30)));
    pieces.push(piece(W, H, Math.PI - rnd(-1.35, -1.0), rnd(14, 30))); // mirrored
  }

  let last = performance.now();
  const start = last;

  const frame = (now) => {
    const k = Math.min((now - last) / 16.67, 3); // 1 = one frame at 60 Hz
    last = now;

    // A light rain from the top for the first 2 seconds.
    if (now - start < 2000) {
      for (let i = 0; i < 2; i++) {
        pieces.push(piece(rnd(0, W), -10, Math.PI / 2 + rnd(-0.4, 0.4), rnd(2, 5)));
      }
    }

    ctx.clearRect(0, 0, W, H);
    for (let i = pieces.length - 1; i >= 0; i--) {
      const p = pieces[i];
      p.life += k;
      p.vx *= 0.985 ** k;
      p.vy = p.vy * 0.985 ** k + 0.35 * dpr * k;
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.rot += p.vr * k;
      p.flip += p.vf * k;

      if (p.life > p.ttl || p.y > H + 50) {
        pieces.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = Math.min(1, (p.ttl - p.life) / 40);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, Math.cos(p.flip));
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.h / 1.4, 0, 6.28);
        ctx.fill();
      } else {
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      }
      ctx.restore();
    }

    if (pieces.length || now - start < 2000) requestAnimationFrame(frame);
    else canvas.remove();
  };

  requestAnimationFrame(frame);
}
