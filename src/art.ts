// Original pixel landscapes for the onboarding board. All coordinates are logical pixels.
export function landscape(mode = 0) {
  const c = document.createElement("canvas"),
    w = (c.width = 384),
    h = (c.height = 194),
    g = c.getContext("2d")!;
  let seed = 1482 + mode * 9;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const r = (x: number, y: number, a: number, b: number, color: string) => {
    g.fillStyle = color;
    g.fillRect(x | 0, y | 0, Math.ceil(a), Math.ceil(b));
  };
  const pal = [
    [
      "#221852",
      "#754aa0",
      "#ff9289",
      "#ffd49b",
      "#72519e",
      "#49377b",
      "#302665",
      "#21194b",
      "#110f2d",
      "#0c0a20",
    ],
    [
      "#101333",
      "#294e87",
      "#72cfbe",
      "#ccffcd",
      "#377e97",
      "#255278",
      "#18385b",
      "#122341",
      "#10162d",
      "#0a0d20",
    ],
    [
      "#361640",
      "#a54468",
      "#ff9056",
      "#ffe4a4",
      "#b85767",
      "#833558",
      "#59254e",
      "#351942",
      "#211332",
      "#100d21",
    ],
  ][mode];
  const gradient = g.createLinearGradient(0, 0, 0, 137);
  pal.slice(0, 4).forEach((color, i) => gradient.addColorStop(i / 3, color));
  g.fillStyle = gradient;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 165; i++) {
    let x = rand() * w,
      y = rand() * 81;
    r(x, y, 1, 1, "#fffbe2a6");
    if (i % 16 === 0) {
      r(x - 1, y, 3, 1, "#fffbd694");
      r(x, y - 1, 1, 3, "#ffffff94");
    }
  }
  const sun = mode === 0 ? 250 : 202;
  for (let y = -25; y <= 25; y++) {
    let l = Math.sqrt(25 ** 2 - y * y);
    r(sun - l, 68 + y, l * 2, 1, "#fff3c5");
  }
  for (let i = 0; i < 34; i++) {
    let x = rand() * w,
      y = rand() * 70 + 31;
    for (let j = 0; j < 10; j++)
      r(
        x + rand() * 46,
        y + rand() * 4,
        rand() * 36,
        1 + rand() * 2,
        mode === 1 ? "#7ce5df35" : "#ffafad40",
      );
  }
  function pine(x: number, y: number, height: number, col: string) {
    r(x - height * 0.024, y - height, Math.max(1, height * 0.044), height, col);
    for (let j = 2; j < height * 0.91; j += 1) {
      let side = ((j % (height * 0.13)) + height * 0.05) * 0.52 + j * 0.074;
      r(x - side, y - height + j, side * 2, 1, col);
      if (rand() > 0.6)
        r(x - side - 1, y - height + j + 1, side * 2 + 2, 1, col);
    }
  }
  for (let k = 0; k < 4; k++) {
    let noise = 0;
    for (let x = 0; x < w; x++) {
      noise = noise * 0.97 + rand() * 2 - 1;
      const y =
        81 +
        k * 14 +
        Math.sin(x * 0.047 + k * 3) * 10 +
        Math.sin(x * 0.113 + k) * 3 +
        noise +
        19 * Math.cos((x - sun) / 46);
      r(x, y, 1, 155 - y, pal[k + 4]);
      if (k >= 2 && rand() < 0.42)
        pine(x, y + 2, rand() * (k - 1) * 9 + 3, pal[k + 4]);
    }
  }
  for (let y = 0; y < 60; y++) {
    r(0, 134 + y, w, 1, pal[5]);
    r(sun - 26 - y * 0.5, 134 + y, 53 + y, 1, "#febd9860");
    for (let i = 0; i < 47; i++) {
      let x = rand() * w;
      r(
        x,
        134 + y,
        rand() * 15,
        1,
        Math.abs(x - sun) < 23 + rand() * y
          ? pal[3] + "bc"
          : pal[rand() > 0.45 ? 6 : 4] + "aa",
      );
    }
  }
  for (let k = 0; k < 2; k++)
    for (let x = 0; x < w; x++) {
      let y =
        135 +
        26 * k +
        54 * Math.cos((x - 212) / 98) +
        6 * Math.sin(x * 0.04) +
        rand() * 2;
      r(x, y, 1, Math.max(0, h - y), pal[k + 8]);
      if (rand() < 0.19)
        pine(
          x,
          y + 3,
          Math.max(0, rand() * (Math.abs(x - 208) - 45) * 0.68 + 4),
          pal[k + 8],
        );
    }
  // Lantern tower, bridge and warm windows
  const tower = (x: number, y: number, size: number) => {
    r(x - size, y, 2 * size, 45, pal[8]);
    r(x - size, y, 3, 45, pal[7]);
    for (let j = 0; j < size * 2.5; j++)
      r(x - j * 0.52, y - size * 2.5 + j, 1 + j * 1.04, 1, pal[9]);
    r(x, y - size * 3.4, 1, size * 1.6, pal[9]);
    r(x + 1, y - size * 3.4, 6, 3, "#ef7079");
    for (let j = 4; j < 23; j += 8)
      for (let dx = -size + 2; dx < size; dx += 4)
        if (rand() > 0.35) r(x + dx, y + j, 1, 3, "#ffcd79");
  };
  r(94, 119, 59, 35, pal[8]);
  tower(102, 102, 6);
  tower(114, 110, 5);
  tower(126, 84, 8);
  tower(140, 104, 5);
  for (let x = 65; x < 186; x++) {
    const y = 136 + Math.sin(x * 0.13) * 3 + Math.abs(x - 124) * 0.39;
    r(x, y, 1, 190 - y, pal[8]);
    if (rand() > 0.5) pine(x, y, rand() * 13, pal[8]);
  }
  for (let x = 0; x < w; x++) {
    const y = 178 + 10 * Math.cos((x - 220) / 45) + rand() * 6;
    r(x, y, 1, h - y, pal[9]);
    if (rand() > 0.65) r(x, y - rand() * 4, 1, 5, pal[9]);
  }
  for (let i = 0; i < 40; i++) {
    let x = rand() * w,
      y = rand() * 52 + 140;
    r(x, y, 1, 1, "#ffe3aa");
  }
  return c.toDataURL();
}
