import { useState, useRef, useEffect } from "react";
import {
  Stage,
  Layer,
  Group,
  Rect,
  Text,
  Line,
  Arrow,
  Image as KImage,
  Transformer,
} from "react-konva";
import type Konva from "konva";
import {
  MousePointer2,
  Hand,
  StickyNote,
  Type,
  Square,
  MoveUpRight,
  Pencil,
  Frame,
  ImagePlus,
  Minus,
  Plus,
  Scan,
  Undo2,
  Redo2,
  Download,
  Trash2,
  AlignStartVertical,
  AlignStartHorizontal,
  ArchiveRestore,
  MessageSquarePlus,
  Magnet,
  FolderInput,
  Eye,
  Package,
} from "lucide-react";
import {
  api,
  Item,
  Task,
  notice,
  source,
  upload,
  useStudio,
  set,
  get,
  uid,
  prefs,
  save,
} from "./model";
import Artifact from "./Artifact";
import { BuildCard, NewBuild } from "./Build";
import { save as saveFile } from "@tauri-apps/plugin-dialog";
const tools = [
  ["select", MousePointer2],
  ["pan", Hand],
  ["note", StickyNote],
  ["text", Type],
  ["box", Square],
  ["arrow", MoveUpRight],
  ["pen", Pencil],
  ["frame", Frame],
  ["comment", MessageSquarePlus],
] as const;
const shortcuts: Record<string, string> = {
  v: "select",
  h: "pan",
  n: "note",
  t: "text",
  b: "box",
  a: "arrow",
  p: "pen",
  f: "frame",
  c: "comment",
};
function Picture({ item: i }: { item: Item }) {
  const [image, show] = useState<HTMLImageElement>();
  useEffect(() => {
    source(i.asset!)
      .then((url) => {
        const img = new Image();
        img.onload = () => show(img);
        img.src = url;
      })
      .catch(notice);
  }, [i.asset]);
  return <KImage image={image} width={i.w} height={i.h} cornerRadius={5} />;
}
export default function Canvas({ task: t }: { task: Task }) {
  const board = useStudio((x) => x.data.boards[t.root]),
    sel = useStudio((x) => x.selected),
    highlight = useStudio((x) => x.highlight);
  const [tool, choose] = useState("select"),
    [snap, toggle] = useState(false),
    [drawing, draw] = useState<Item>(),
    [edit, editItem] = useState<Item>(),
    [preview, open] = useState(""),
    [building, build] = useState(false),
    [picked, pick] = useState("");
  const [band, stretch] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
    keep: string[];
  }>();
  const ref = useRef<HTMLDivElement>(null),
    stage = useRef<Konva.Stage>(null),
    trans = useRef<Konva.Transformer>(null),
    input = useRef<HTMLInputElement>(null);
  const [size, resize] = useState({ width: 1, height: 1 }),
    key = "camera" + t.id;
  const [cam, camera] = useState(prefs(key, { x: 0, y: 0, z: 1 }));
  const undo = useRef<Item[][]>([]),
    redo = useRef<Item[][]>([]),
    lock = useRef(false),
    revision = useRef(board.revision);
  const items = board.items;
  function fit() {
    const all = items.filter((i) => !i.task || i.task === t.id);
    const group = all.length ? all : items;
    if (!group.length) {
      camera({ x: 0, y: 0, z: 1 });
      return;
    }
    const x = Math.min(...group.map((i) => i.x)),
      y = Math.min(...group.map((i) => i.y)) - 24;
    const w = Math.max(...group.map((i) => i.x + i.w)) - x,
      h = Math.max(...group.map((i) => i.y + i.h)) - y;
    const z = Math.min(
      1.35,
      (size.width - Math.min(80, size.width * 0.13)) / w,
      (size.height - 155) / h,
    );
    camera({
      x: (size.width - w * z) / 2 - x * z,
      y: (size.height - h * z) / 2 - y * z,
      z,
    });
  }

  useEffect(() => {
    const r = new ResizeObserver(([v]) =>
      resize({ width: v.contentRect.width, height: v.contentRect.height }),
    );
    r.observe(ref.current!);
    return () => r.disconnect();
  }, []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current && size.width > 100) {
      first.current = false;
      if (!localStorage.getItem(key)) fit();
    }
  }, [size]);
  const reveal = useStudio((x) => x.reveal);
  useEffect(() => {
    const i = items.find((i) => i.id === reveal);
    if (!i || size.width <= 100) return;
    const z = Math.min(1, (size.width - 80) / i.w, (size.height - 155) / i.h);
    camera({
      z,
      x: size.width / 2 - (i.x + i.w / 2) * z,
      y: size.height / 2 - (i.y + i.h / 2) * z,
    });
    set({ reveal: "" });
  }, [reveal, size, items]);
  useEffect(() => {
    if (!first.current) save(key, cam);
  }, [cam]);
  useEffect(() => {
    if (board.revision !== revision.current) {
      undo.current = [];
      redo.current = [];
      revision.current = board.revision;
    }
  }, [board.revision]);
  const select = (ids: string[]) => {
    set({ selected: ids });
    api("selection", { id: t.id, items: ids }).catch(notice);
  };
  useEffect(() => {
    trans.current?.nodes(
      sel
        .map((id) => stage.current?.findOne("#" + id))
        .filter(Boolean) as Konva.Node[],
    );
  }, [sel, items]);
  function commit(next: Item[], history = true) {
    if (lock.current) return notice("Finishing previous edit");
    lock.current = true;
    revision.current = board.revision + 1;
    if (history) {
      undo.current = [...undo.current.slice(-79), items];
      redo.current = [];
    }
    api("board", { id: t.id, revision: board.revision, items: next })
      .catch((e) => {
        revision.current = board.revision;
        notice(e);
      })
      .finally(() => (lock.current = false));
  }
  function align(axis: "x" | "y") {
    const to = Math.min(
      ...items.filter((i) => sel.includes(i.id)).map((i) => i[axis]),
    );
    commit(items.map((i) => (sel.includes(i.id) ? { ...i, [axis]: to } : i)));
  }
  function step(back = true) {
    const a = back ? undo : redo,
      b = back ? redo : undo,
      next = a.current.pop();
    if (next) {
      b.current.push(items);
      commit(next, false);
      select([]);
    }
  }
  function remove() {
    commit(items.filter((i) => !sel.includes(i.id)));
    select([]);
  }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if ((e.target as HTMLElement).closest("input,textarea,[role=dialog]"))
        return;
      if (e.key === "Delete" && sel.length) remove();
      if (e.key === "Escape") {
        choose("select");
        select([]);
      }
      const picked = !e.ctrlKey && !e.altKey && !e.metaKey && shortcuts[e.key];
      if (picked) choose(picked);
      if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        step(!e.shiftKey);
      }
    }
    function paste(e: ClipboardEvent) {
      if (
        !(e.target as HTMLElement)?.closest?.("textarea,input") &&
        e.clipboardData?.files.length
      )
        addImages(Array.from(e.clipboardData.files));
    }
    window.addEventListener("keydown", keydown);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("paste", paste);
    };
  });
  function zoom(f: number, p = { x: size.width / 2, y: size.height / 2 }) {
    const z = Math.min(5, Math.max(0.09, cam.z * f));
    camera({
      z,
      x: p.x - ((p.x - cam.x) * z) / cam.z,
      y: p.y - ((p.y - cam.y) * z) / cam.z,
    });
  }
  function point() {
    const p = stage.current!.getPointerPosition()!;
    return { x: (p.x - cam.x) / cam.z, y: (p.y - cam.y) / cam.z };
  }
  async function addImages(files: File[]) {
    try {
      const added: Item[] = [];
      for (const file of files) {
        const asset = await upload(file),
          img = new Image();
        img.src = await source(asset);
        await img.decode();
        const w = Math.min(420, img.width);
        added.push({
          id: uid(),
          type: "image",
          asset,
          x: (size.width / 2 - cam.x) / cam.z - 120 + added.length * 30,
          y: (size.height / 2 - cam.y) / cam.z - 100 + added.length * 35,
          w,
          h: (w * img.height) / img.width,
          text: file.name,
        });
      }
      commit([...items, ...added]);
      select(added.map((i) => i.id));
    } catch (e) {
      notice(e);
    }
  }
  function start(e: Konva.KonvaEventObject<MouseEvent>) {
    if (tool === "pan" || e.target.getParent() === trans.current) return;
    if (tool === "select") {
      // Dragging over empty canvas selects; Shift adds to what is selected.
      if (e.target === stage.current) {
        const keep = e.evt.shiftKey ? sel : [];
        if (!keep.length) select([]);
        stretch({ ...point(), w: 0, h: 0, keep });
      }
      return;
    }
    const i: Item = {
      id: uid(),
      type: tool,
      ...point(),
      w: 210,
      h: 150,
      task: t.id,
    };
    if (["pen", "arrow", "box", "frame"].includes(tool)) {
      draw({ ...i, w: 1, h: 1, points: [0, 0, 0, 0] });
      return;
    }
    editItem({ ...i, text: "", h: tool === "text" ? 55 : 135 });
    choose("select");
  }
  function move() {
    if (band) {
      const p = point();
      stretch({ ...band, w: p.x - band.x, h: p.y - band.y });
      return;
    }
    if (!drawing) return;
    const i = drawing,
      { x, y } = point(),
      w = x - i.x,
      h = y - i.y;
    draw({
      ...i,
      w,
      h,
      points: i.type === "pen" ? [...i.points!, w, h] : [0, 0, w, h],
    });
  }
  function end() {
    if (band) {
      const left = Math.min(band.x, band.x + band.w),
        top = Math.min(band.y, band.y + band.h),
        right = left + Math.abs(band.w),
        bottom = top + Math.abs(band.h);
      stretch(undefined);
      // Only items wholly inside, so a frame is not caught by its contents.
      const inside = items.filter(
        (i) =>
          !i.points &&
          i.x >= left &&
          i.y >= top &&
          i.x + i.w <= right &&
          i.y + i.h <= bottom,
      );
      if (inside.length)
        select([...new Set([...band.keep, ...inside.map((i) => i.id)])]);
      return;
    }
    if (!drawing) return;
    let i = drawing;
    if (["box", "frame"].includes(i.type))
      i = {
        ...i,
        x: i.x + Math.min(0, i.w),
        y: i.y + Math.min(0, i.h),
        w: Math.max(70, Math.abs(i.w)),
        h: Math.max(60, Math.abs(i.h)),
        text: i.type === "frame" ? "New frame" : "",
      };
    commit([...items, i]);
    draw(undefined);
    select([i.id]);
    choose("select");
  }
  async function exportPng() {
    const tr = trans.current!;
    tr.hide();
    const nodes = sel.length
      ? tr.nodes()
      : stage
          .current!.getLayers()[0]
          .getChildren()
          .filter((n) => n !== tr);
    const boxes = nodes.map((n) => n.getClientRect()),
      x = Math.min(...boxes.map((b) => b.x)),
      y = Math.min(...boxes.map((b) => b.y));
    if (!boxes.length) {
      tr.show();
      return;
    }
    const width = Math.max(...boxes.map((b) => b.x + b.width)) - x,
      height = Math.max(...boxes.map((b) => b.y + b.height)) - y;
    const hide = sel.length
      ? stage
          .current!.getLayers()[0]
          .getChildren()
          .filter((n) => !nodes.includes(n))
      : [];
    hide.forEach((n) => n.hide());
    const url = stage.current!.toDataURL({
      x,
      y,
      width,
      height,
      pixelRatio: Math.min(1 / cam.z, 6000 / Math.max(width, height)),
    });
    hide.forEach((n) => n.show());
    tr.show();
    if (get().sample) {
      const a = document.createElement("a");
      a.href = url;
      a.download = "board.png";
      a.click();
    } else {
      const path = await saveFile({ defaultPath: "board.png" });
      if (path) await api("export", { path, data: url.split(",")[1] });
    }
  }
  const active = items.find((i) => i.id === sel[0]);
  const shown = items.find((i) => i.id === preview && i.file);
  const card = items.find((i) => i.id === picked && i.type === "build");
  return (
    <div
      ref={ref}
      className={"canvas " + tool}
      style={{
        backgroundPosition: cam.x + "px " + cam.y + "px",
        backgroundSize:
          Math.max(10, 24 * cam.z) + "px " + Math.max(10, 24 * cam.z) + "px",
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        addImages(Array.from(e.dataTransfer.files));
      }}
    >
      <Stage
        ref={stage}
        {...size}
        x={cam.x}
        y={cam.y}
        scaleX={cam.z}
        scaleY={cam.z}
        draggable={tool === "pan"}
        onDragEnd={(e) => {
          if (e.target === stage.current)
            camera({ ...cam, ...e.target.position() });
        }}
        onWheel={(e) => {
          e.evt.preventDefault();
          zoom(
            e.evt.deltaY > 0 ? 0.9 : 1.11,
            stage.current!.getPointerPosition()!,
          );
        }}
        onMouseDown={start}
        onMouseMove={move}
        onMouseUp={end}
      >
        <Layer>
          {[...items, ...(drawing ? [drawing] : [])]
            .sort((a, b) => +(b.type === "frame") - +(a.type === "frame"))
            .map((i) => {
              const line = ["arrow", "pen"].includes(i.type),
                note = ["note", "comment"].includes(i.type),
                frame = i.type === "frame";
              return (
                <Group
                  id={i.id}
                  key={i.id}
                  x={i.x}
                  y={i.y}
                  draggable={tool === "select"}
                  listening={tool === "select"}
                  onMouseDown={(e) => {
                    if (e.evt.shiftKey)
                      select(
                        sel.includes(i.id)
                          ? sel.filter((k) => k !== i.id)
                          : [...sel, i.id],
                      );
                    else if (!sel.includes(i.id)) select([i.id]);
                  }}
                  onDblClick={() => {
                    if (i.file) open(i.id);
                    else if (i.type === "build") pick(i.id);
                    else if (!line && i.type !== "image") editItem(i);
                  }}
                  onDragEnd={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const p = e.target.position(),
                      round = (v: number) =>
                        snap ? Math.round(v / 12) * 12 : v;
                    const dx = round(p.x) - i.x,
                      dy = round(p.y) - i.y;
                    commit(
                      items.map((j) =>
                        sel.includes(j.id) || j.id === i.id
                          ? { ...j, x: j.x + dx, y: j.y + dy }
                          : j,
                      ),
                    );
                  }}
                >
                  {line ? (
                    i.type === "arrow" ? (
                      <Arrow
                        points={i.points!}
                        stroke="#b195ff"
                        fill="#b195ff"
                        strokeWidth={4}
                      />
                    ) : (
                      <Line
                        points={i.points!}
                        stroke="#f6c975"
                        strokeWidth={4}
                        lineCap="round"
                      />
                    )
                  ) : (
                    <>
                      {i.asset ? (
                        <Picture item={i} />
                      ) : (
                        <Rect
                          width={i.w}
                          height={i.h}
                          fill={
                            i.file || i.type === "build"
                              ? "#25232f"
                              : note
                                ? i.color ||
                                  (i.type === "comment" ? "#c2eee4" : "#ffe6a5")
                                : frame
                                  ? "#202026"
                                  : i.type === "box"
                                    ? "#9563ff35"
                                    : "transparent"
                          }
                          stroke={
                            i.file || i.type === "build"
                              ? "#7e63c4"
                              : frame
                                ? "#494851"
                                : i.type === "box"
                                  ? "#b395ff"
                                  : undefined
                          }
                          cornerRadius={7}
                        />
                      )}
                      {i.type !== "image" && (
                        <Text
                          text={
                            i.file
                              ? i.file.split("/").pop() +
                                "\n\nDouble-click to open"
                              : i.type === "build"
                                ? i.text + "\n\nDouble-click to open"
                                : i.text
                          }
                          width={i.w}
                          y={frame ? -29 : 0}
                          padding={frame ? 0 : 16}
                          lineHeight={1.4}
                          fontSize={frame ? 17 : i.type === "text" ? 24 : 18}
                          fontFamily="system-ui"
                          fill={note ? "#30283e" : "#dddbe6"}
                        />
                      )}
                      {highlight === i.id && (
                        <Rect
                          width={i.w}
                          height={i.h}
                          stroke="#d3b9ff"
                          strokeWidth={6}
                        />
                      )}
                    </>
                  )}
                </Group>
              );
            })}
          {band && (
            <Rect
              x={band.x}
              y={band.y}
              width={band.w}
              height={band.h}
              fill="#9563ff22"
              stroke="#b395ff"
              strokeWidth={1 / cam.z}
              listening={false}
            />
          )}
          <Transformer
            ref={trans}
            rotateEnabled={false}
            flipEnabled={false}
            enabledAnchors={
              sel.length === 1 && !active?.points ? ["bottom-right"] : []
            }
            anchorFill="#b094ff"
            borderStroke="#aa8aff"
            anchorStroke="#fff"
            onTransformEnd={() => {
              const node = trans.current!.nodes()[0];
              if (!node || !active) return;
              const next = {
                ...active,
                w: Math.max(30, active.w * node.scaleX()),
                h: Math.max(30, active.h * node.scaleY()),
              };
              node.scale({ x: 1, y: 1 });
              commit(items.map((i) => (i.id === next.id ? next : i)));
            }}
          />
        </Layer>
      </Stage>
      <div className="float tools row">
        {tools.map(([name, Icon]) => (
          <button
            className={name === tool ? "on" : ""}
            key={name}
            title={
              name +
              " · " +
              Object.keys(shortcuts)
                .find((k) => shortcuts[k] === name)!
                .toUpperCase()
            }
            onClick={() => choose(name)}
          >
            <Icon />
          </button>
        ))}
        <i />
        <button title="Import images" onClick={() => input.current?.click()}>
          <ImagePlus />
        </button>
        <input
          hidden
          ref={input}
          type="file"
          multiple
          accept="image/*"
          onChange={(e) => {
            addImages(Array.from(e.target.files || []));
            e.target.value = "";
          }}
        />
      </div>
      <div className="float lower row">
        <button title="Undo" onClick={() => step()}>
          <Undo2 />
        </button>
        <button title="Redo" onClick={() => step(false)}>
          <Redo2 />
        </button>
        <button
          className={snap ? "on" : ""}
          title="Snap to grid"
          onClick={() => toggle(!snap)}
        >
          <Magnet />
        </button>
        {!!sel.length && (
          <>
            <button title="Delete selection" onClick={remove}>
              <Trash2 />
            </button>
            {sel.length > 1 && (
              <>
                <button title="Align left" onClick={() => align("x")}>
                  <AlignStartVertical />
                </button>
                <button title="Align top" onClick={() => align("y")}>
                  <AlignStartHorizontal />
                </button>
              </>
            )}
            {active?.file && (
              <button title="Open file" onClick={() => open(active.id)}>
                <Eye />
              </button>
            )}
            {active?.asset && !active.file && (
              <button
                title="Import into game"
                onClick={() =>
                  api("asset", { id: t.id, key: active.asset, import: true })
                    .then((k) => notice("Imported " + k))
                    .catch(notice)
                }
              >
                <FolderInput />
              </button>
            )}
          </>
        )}
        {!!board.removed?.length && (
          <button
            title={
              "Bring back " + board.removed.length + " removed by an agent"
            }
            onClick={() => api("unremove", { id: t.id }).catch(notice)}
          >
            <ArchiveRestore />
          </button>
        )}
        <button title="Build game" onClick={() => build(true)}>
          <Package />
        </button>
        <button title="Export PNG" onClick={() => exportPng().catch(notice)}>
          <Download />
        </button>
      </div>
      <div className="float zoom row">
        <button onClick={() => zoom(0.85)}>
          <Minus />
        </button>
        <small>{Math.round(cam.z * 100)}%</small>
        <button onClick={() => zoom(1.18)}>
          <Plus />
        </button>
        <button title="Fit artwork" onClick={fit}>
          <Scan />
        </button>
      </div>
      {shown && <Artifact item={shown} close={() => open("")} />}
      {building && <NewBuild task={t.id} close={() => build(false)} />}
      {card && <BuildCard task={t.id} item={card} close={() => pick("")} />}
      {edit && (
        <div className="float editing">
          <textarea
            autoFocus
            value={edit.text || ""}
            placeholder="Write here…"
            onChange={(e) => editItem({ ...edit, text: e.target.value })}
          />
          <div className="row end">
            <button onClick={() => editItem(undefined)}>Cancel</button>
            <button
              className="primary"
              onClick={() => {
                commit([...items.filter((i) => i.id !== edit.id), edit]);
                editItem(undefined);
              }}
            >
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
