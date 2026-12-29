import { useEffect, useState } from "react";
import { source, notice } from "./model";

/** Plays a sprite sheet laid out as a grid, row by row. */
export default function Sprite({ asset }: { asset: string }) {
  const [image, load] = useState<HTMLImageElement>();
  const [columns, across] = useState(4),
    [rows, down] = useState(1),
    [fps, speed] = useState(8),
    [frame, step] = useState(0);
  useEffect(() => {
    source(asset)
      .then((url) => {
        const img = new Image();
        img.onload = () => load(img);
        img.src = url;
      })
      .catch(notice);
  }, [asset]);
  useEffect(() => {
    step(0);
    const timer = setInterval(
      () => step((n) => (n + 1) % (columns * rows)),
      1000 / fps,
    );
    return () => clearInterval(timer);
  }, [columns, rows, fps]);
  if (!image) return null;
  const w = image.width / columns,
    h = image.height / rows,
    scale = Math.min(8, 320 / Math.max(w, h));
  const field = (
    label: string,
    value: number,
    change: (n: number) => void,
    max: number,
  ) => (
    <label>
      {label}
      <input
        type="number"
        min={1}
        max={max}
        value={value}
        onChange={(e) => change(Math.max(1, Math.min(max, +e.target.value)))}
      />
    </label>
  );
  return (
    <div className="sprite">
      <div className="row">
        {field("Columns", columns, across, 64)}
        {field("Rows", rows, down, 64)}
        {field("Frames per second", fps, speed, 60)}
      </div>
      <div
        role="img"
        aria-label={"Animation frame " + (frame + 1)}
        style={{
          width: w * scale,
          height: h * scale,
          backgroundImage: `url(${image.src})`,
          backgroundSize: `${image.width * scale}px ${image.height * scale}px`,
          backgroundPosition: `${-(frame % columns) * w * scale}px ${-Math.floor(frame / columns) * h * scale}px`,
          imageRendering: "pixelated",
        }}
      />
    </div>
  );
}
