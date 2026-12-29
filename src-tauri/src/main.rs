use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as V};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    os::unix::{
        fs::PermissionsExt,
        net::{UnixListener, UnixStream},
        process::CommandExt,
    },
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
mod agent;
mod artifacts;
mod bridge;
mod build;
mod checkpoint;
mod live;
mod options;
mod project;
mod steps;

fn uid() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}
fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn output(c: &mut Command) -> Result<String> {
    let o = c
        .output()
        .with_context(|| format!("Cannot run {:?}", c.get_program()))?;
    ensure!(
        o.status.success(),
        "{}{}",
        String::from_utf8_lossy(&o.stderr),
        String::from_utf8_lossy(&o.stdout)
    );
    Ok(String::from_utf8_lossy(&o.stdout).into_owned())
}
#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default)]
struct Task {
    id: String,
    name: String,
    root: PathBuf,
    path: PathBuf,
    branch: String,
    base: String,
    from: String,
    provider: String,
    model: String,
    /// "manual" (also when empty), "plan" or "auto".
    mode: String,
    /// Thinking effort; empty leaves the provider default.
    effort: String,
    session: String,
    status: String,
    archived: bool,
    merged: bool,
    pending: Vec<String>,
    queue: Option<V>,
    /// Messages written while a turn was running, sent one per finished turn.
    followups: Vec<V>,
    /// Files were rolled back, which the next prompt tells the agent.
    restored: bool,
    /// The project brief this task's agent was last given.
    briefed: String,
    usage: V,
    updated: u64,
}
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
struct Board {
    revision: u64,
    items: Vec<V>,
    selection: Vec<String>,
    /// Items an agent removed, so the user can bring them back.
    removed: Vec<V>,
}
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
struct Data {
    projects: Vec<PathBuf>,
    tasks: Vec<Task>,
    boards: HashMap<PathBuf, Board>,
    /// Per project: standing notes every agent is given.
    briefs: HashMap<PathBuf, String>,
    settings: V,
}
struct Hub {
    db: Connection,
    data: Data,
    dir: PathBuf,
    runs: HashMap<String, i32>,
    answers: HashMap<String, mpsc::Sender<V>>,
    gates: HashMap<String, Arc<Mutex<()>>>,
    displays: HashMap<String, live::Display>,
    /// Worktree trees already shown on the canvas, for tasks with an agent run.
    baselines: HashMap<String, String>,
    /// Tasks whose private display is still starting.
    launching: std::collections::HashSet<String>,
    runtime: tokio::runtime::Handle,
    #[cfg(feature = "desktop")]
    app: Option<tauri::AppHandle>,
}
type Shared = Arc<Mutex<Hub>>;
impl Hub {
    fn open(dir: PathBuf, runtime: tokio::runtime::Handle) -> Result<Self> {
        fs::create_dir_all(dir.join("assets"))?;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        let db = Connection::open(dir.join("studio.sqlite"))?;
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,body TEXT); CREATE TABLE IF NOT EXISTS chat(seq INTEGER PRIMARY KEY,task TEXT,id TEXT UNIQUE,body TEXT); CREATE INDEX IF NOT EXISTS transcript ON chat(task,seq);")?;
        let mut data: Data = serde_json::from_str(
            &db.query_row("SELECT body FROM state WHERE id=1", [], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
            .unwrap_or("{}".into()),
        )?;
        if !data.settings.is_object() {
            data.settings = json!({});
        }
        db.execute("UPDATE chat SET body=json_set(body,'$.status','expired') WHERE json_extract(body,'$.status')='pending'",[])?;
        for t in &mut data.tasks {
            if matches!(
                t.status.as_str(),
                "working" | "input" | "approval" | "control" | "stopping"
            ) {
                t.status = "paused".into()
            }
            t.pending.clear();
        }
        let h = Self {
            dir,
            db,
            data,
            runs: HashMap::new(),
            answers: HashMap::new(),
            gates: HashMap::new(),
            displays: HashMap::new(),
            baselines: HashMap::new(),
            launching: Default::default(),
            runtime,
            #[cfg(feature = "desktop")]
            app: None,
        };
        for t in &h.data.tasks {
            if t.status == "paused" {
                h.close_tools(&t.id)?
            }
        }
        h.save()?;
        Ok(h)
    }
    fn task(&self, id: &str) -> Result<&Task> {
        self.data
            .tasks
            .iter()
            .find(|t| t.id == id)
            .context("Select a task")
    }
    fn has_display(&self, id: &str) -> bool {
        self.displays.contains_key(id) || self.launching.contains(id)
    }
    fn edit(&mut self, id: &str) -> Result<&mut Task> {
        self.data
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .context("Unknown task")
    }
    fn emit(&self, kind: &str, v: V) {
        #[cfg(feature = "desktop")]
        if let Some(a) = &self.app {
            use tauri::Emitter;
            let _ = a.emit(kind, v);
        }
    }
    fn save(&self) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO state VALUES(1,?)",
            [serde_json::to_string(&self.data)?],
        )?;
        self.emit("studio", json!(self.data));
        Ok(())
    }
    fn msg(&self, id: &str, mut v: V) -> Result<String> {
        if v["id"].is_null() {
            v["id"] = json!(uid())
        }
        if v["time"].is_null() {
            v["time"] = json!(now())
        }
        let key = s(&v["id"]).to_owned();
        self.db.execute("INSERT INTO chat(task,id,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",rusqlite::params![id,key,v.to_string()])?;
        self.emit("message", json!({"task":id,"message":v}));
        Ok(key)
    }
    fn get(&self, key: &str) -> Result<V> {
        Ok(serde_json::from_str(&self.db.query_row(
            "SELECT body FROM chat WHERE id=?",
            [key],
            |r| r.get::<_, String>(0),
        )?)?)
    }
    fn resolve(&mut self, id: &str, key: &str, v: V) -> Result<()> {
        ensure!(
            self.task(id)?.pending.iter().any(|p| p == key),
            "This request has expired"
        );
        let mut m = self.get(key)?;
        let cancel = v.is_null();
        if m["kind"] == "approval" && !cancel {
            ensure!(v.is_boolean(), "Choose Allow or Deny")
        }
        if m["kind"] == "question" && !cancel {
            ensure!(
                v.as_array()
                    .is_some_and(|a| a.len() == m["questions"].as_array().map_or(0, Vec::len)
                        && a.iter().all(|x| !s(x).trim().is_empty())),
                "Answer every question"
            )
        }
        m["status"] = json!(if cancel { "expired" } else { "answered" });
        m["answer"] = v.clone();
        self.msg(id, m)?;
        self.edit(id)?.pending.retain(|p| p != key);
        let mut status = "working";
        for k in &self.task(id)?.pending {
            if self.get(k)?["kind"] == "approval" {
                status = "approval";
                break;
            }
            status = "input"
        }
        self.edit(id)?.status = status.into();
        if let Some(tx) = self.answers.remove(key) {
            let _ = tx.send(v);
        }
        self.save()
    }
    fn close_tools(&self, id: &str) -> Result<()> {
        let mut st=self.db.prepare("SELECT body FROM chat WHERE task=? AND seq > COALESCE((SELECT max(seq) FROM chat WHERE task=? AND json_extract(body,'$.kind')='user'),0) AND json_extract(body,'$.kind')='tool' AND json_extract(body,'$.done')=0")?;
        let rows = st
            .query_map([id, id], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        for row in rows {
            let mut m: V = serde_json::from_str(&row)?;
            m["done"] = json!(true);
            m["interrupted"] = json!(true);
            self.msg(id, m)?;
        }
        Ok(())
    }
    fn expire(&mut self, id: &str) -> Result<()> {
        for key in self.task(id)?.pending.clone() {
            self.resolve(id, &key, V::Null)?
        }
        Ok(())
    }
}
fn dispatch(h: &Shared, op: &str, a: V) -> Result<V> {
    let id = s(&a["id"]);
    if op == "send" || op == "resume" {
        return agent::enqueue(h, id, a.clone());
    }
    if op == "control" {
        // Wait for any executing editor RPC, then revoke input and reap the agent before enabling the viewer.
        let gate = h
            .lock()
            .unwrap()
            .gates
            .entry(id.into())
            .or_default()
            .clone();
        let _guard = gate.lock().unwrap();
        {
            let mut x = h.lock().unwrap();
            x.task(id)?;
            if let Some(pid) = x.runs.get(id).copied() {
                ensure!(pid > 0, "Agent starting, retry in a moment");
                unsafe {
                    libc::kill(-pid, libc::SIGKILL);
                }
            }
            x.expire(id)?;
            let t = x.edit(id)?;
            t.queue = None;
            t.status = "stopping".into();
            x.save()?;
        }
        for _ in 0..200 {
            {
                let mut x = h.lock().unwrap();
                if !x.runs.contains_key(id) {
                    x.edit(id)?.status = "control".into();
                    x.save()?;
                    return Ok(V::Null);
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
        bail!("Waiting for agent to stop. Retry takeover.")
    }
    if op == "options" {
        // Starts a CLI, so it must not hold the lock.
        let dir = h.lock().unwrap().dir.clone();
        return options::read(&dir, s(&a["provider"]));
    }
    if op == "skills" {
        // Project skills live in the task's own files.
        let path = h.lock().unwrap().task(id)?.path.clone();
        return options::skills(&path, s(&a["provider"]));
    }
    if op == "restore" {
        checkpoint::restore(h, id, s(&a["message"]))?;
        return Ok(V::Null);
    }
    if op == "review" {
        let task = h.lock().unwrap().task(id)?.clone();
        return project::review(&task, &a);
    }
    if op == "terminal" {
        return project::terminal(h, id, s(&a["command"]));
    }
    if op == "launch" {
        return live::launch(h, id, &a);
    }
    if op == "godot" {
        return live::call(h, id, &a);
    }
    if op == "build" {
        return build::create(h, id, s(&a["target"]));
    }
    if op == "build_action" {
        return build::manage(h, &a);
    }
    let mut x = h.lock().unwrap();
    match op {
        "state" => return Ok(json!(x.data)),
        "history" => {
            let mut st =
                x.db.prepare("SELECT body FROM chat WHERE task=? ORDER BY seq")?;
            let mut messages = vec![];
            for m in st.query_map([id], |r| r.get::<_, String>(0))? {
                messages.push(serde_json::from_str::<V>(&m?)?)
            }
            return Ok(json!(messages));
        }
        "answer" => x.resolve(id, s(&a["key"]), a["answer"].clone())?,
        "configure" => {
            let mode = s(&a["mode"]);
            ensure!(
                matches!(mode, "manual" | "plan" | "auto"),
                "Unknown agent mode"
            );
            ensure!(
                !x.runs.contains_key(id) && x.task(id)?.queue.is_none(),
                "Wait for the agent to finish"
            );
            let t = x.edit(id)?;
            t.mode = mode.into();
            t.model = s(&a["model"]).into();
            t.effort = s(&a["effort"]).into();
        }
        "unqueue" => x.edit(id)?.followups.clear(),
        "brief" => {
            let root = PathBuf::from(s(&a["root"]));
            ensure!(x.data.projects.contains(&root), "Unknown project");
            let text = s(&a["text"]).trim();
            ensure!(
                text.len() <= 20_000,
                "Keep the brief under 20,000 characters"
            );
            x.data.briefs.insert(root, text.into());
        }
        "rename" => {
            let name = s(&a["name"]).trim().to_owned();
            ensure!(!name.is_empty(), "Enter a task name");
            let t = x.edit(id)?;
            let (old, root) = (std::mem::replace(&mut t.name, name.clone()), t.root.clone());
            let board = x.data.boards.entry(root).or_default();
            // The frame keeps its own label if someone rewrote it.
            for item in &mut board.items {
                if item["task"] == id && item["type"] == "frame" && item["text"] == old.as_str() {
                    item["text"] = json!(name);
                    board.revision += 1;
                }
            }
        }
        // Only drops the entry: files, tasks and the board stay for reopening.
        "forget" => {
            let root = PathBuf::from(s(&a["root"]));
            ensure!(
                !x.data.tasks.iter().any(|t| t.root == root
                    && (x.runs.contains_key(&t.id) || x.has_display(&t.id) || t.queue.is_some())),
                "Stop this project's agents and displays first"
            );
            x.data.projects.retain(|p| *p != root);
        }
        "unremove" => {
            let root = x.task(id)?.root.clone();
            let board = x.data.boards.entry(root).or_default();
            let back = std::mem::take(&mut board.removed);
            board.items.extend(back);
            board.revision += 1;
        }
        "settings" => {
            x.data.settings = a["settings"].clone();
            x.save()?;
            drop(x);
            agent::schedule(h);
            return Ok(V::Null);
        }
        "running" => return Ok(json!(x.displays.keys().collect::<Vec<_>>())),
        "release" => {
            let t = x.task(id)?;
            ensure!(
                t.status == "control",
                "This display is not under manual control"
            );
            let changed = project::changed(t);
            x.edit(id)?.status = if changed { "review" } else { "ready" }.into();
        }
        "stop" => {
            let running = x.runs.get(id).copied();
            x.expire(id)?;
            if let Some(pid) = running {
                ensure!(pid > 0, "Wait for the agent to start");
                unsafe {
                    libc::kill(-pid, libc::SIGKILL);
                }
            }
            let t = x.edit(id)?;
            t.queue = None;
            t.followups.clear();
            t.status = if running.is_some() {
                "stopping"
            } else {
                "paused"
            }
            .into();
        }
        "display" => return live::info(&mut x, id, &a),
        "shutdown" => {
            ensure!(
                !x.runs.contains_key(id),
                "Stop the agent before closing its display"
            );
            x.displays.remove(id);
            if let Ok(t) = x.task(id) {
                if !t.merged && t.status != "control" && project::changed(t) {
                    x.edit(id)?.status = "review".into()
                }
            }
        }
        "export" => {
            let p = Path::new(s(&a["path"]));
            ensure!(
                p.extension().is_some_and(|e| e == "png") && !p.is_symlink(),
                "Select a PNG file"
            );
            let bytes = B64.decode(s(&a["data"]))?;
            ensure!(bytes.starts_with(b"\x89PNG"), "Invalid PNG");
            fs::write(p, bytes)?;
            return Ok(V::Null);
        }
        "asset" => return project::asset(&x, &a),
        "board" => {
            let root = x.task(id)?.root.clone();
            let b = x.data.boards.entry(root).or_default();
            ensure!(
                a["revision"] == b.revision,
                "Board changed. Retry the edit."
            );
            b.items = serde_json::from_value(a["items"].clone())?;
            b.revision += 1;
        }
        "selection" => {
            let root = x.task(id)?.root.clone();
            x.data.boards.entry(root).or_default().selection =
                serde_json::from_value(a["items"].clone())?;
        }
        "notify" => {
            if x.data.settings["notify"] == true {
                Command::new("notify-send")
                    .args(["--", "OpenDerg", s(&a["text"])])
                    .spawn()?;
            }
            return Ok(V::Null);
        }
        "check" => {
            let mut r = json!({});
            for name in [
                "git",
                "claude",
                "codex",
                "godot",
                "Xvnc",
                "openbox",
                "xauth",
                "xdotool",
                "import",
                "notify-send",
            ] {
                let path = if name == "godot" {
                    live::engine(&x)
                } else {
                    name
                };
                r[name] = json!(std::env::split_paths(
                    &std::env::var_os("PATH").unwrap_or_default()
                )
                .any(|p| p.join(path).is_file()))
            }
            return Ok(r);
        }
        _ => return project::handle(&mut x, op, &a),
    }
    x.save()?;
    Ok(V::Null)
}
#[cfg(feature = "desktop")]
#[tauri::command]
async fn studio(
    state: tauri::State<'_, Shared>,
    op: String,
    args: V,
) -> std::result::Result<V, String> {
    let h = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        dispatch(&h, &op, args).map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}
fn main() -> Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--mcp") {
        return bridge::proxy();
    }
    #[cfg(feature = "desktop")]
    {
        use tauri::Manager;
        let rt = tokio::runtime::Runtime::new()?;
        let handle = rt.handle().clone();
        tauri::Builder::default()
            .plugin(tauri_plugin_dialog::init())
            .setup(move |app| {
                live::reap_orphans();
                let mut hub = Hub::open(app.path().app_data_dir()?, handle)?;
                hub.app = Some(app.handle().clone());
                let h = Arc::new(Mutex::new(hub));
                app.manage(h.clone());
                agent::schedule(&h);
                Ok(())
            })
            .on_window_event(|win,event|{
                use tauri_plugin_dialog::{DialogExt,MessageDialogButtons};
                if let tauri::WindowEvent::CloseRequested{api,..}=event{
                    let shared=win.state::<Shared>();
                    let x=shared.lock().unwrap();
                    if x.displays.is_empty()&&x.runs.is_empty(){return}
                    api.prevent_close();
                    let text=format!("{} active agents and {} private displays will stop. Save your work in Godot first. Unsaved scene edits will be lost.",x.runs.len(),x.displays.len());
                    drop(x);
                    let window=win.clone();
                    win.dialog().message(text).title("Quit OpenDerg?")
                        .buttons(MessageDialogButtons::OkCancelCustom("Quit".into(),"Keep working".into()))
                        .show(move |ok|{if ok{let _=window.destroy();}});
                }
            })
            .register_uri_scheme_protocol("artifact", |app, request| {
                use tauri::http::{Response, StatusCode};
                let shared = app.app_handle().state::<Shared>();
                let found = artifacts::resource(shared.inner(), request.uri().path());
                let (status, mime, body) = match found {
                    Ok((mime, body)) => (StatusCode::OK, mime, body),
                    Err(_) => (StatusCode::NOT_FOUND, "text/plain", vec![]),
                };
                Response::builder()
                    .status(status)
                    .header("Content-Type", mime)
                    .header("Content-Security-Policy", artifacts::POLICY)
                    // Lets a sandboxed page load its own scripts and styles.
                    .header("Access-Control-Allow-Origin", "*")
                    .body(body)
                    .unwrap()
            })
            .invoke_handler(tauri::generate_handler![studio])
            .build(tauri::generate_context!())?
            .run(|app, e| {
                if let tauri::RunEvent::Exit = e {
                    let h = app.state::<Shared>();
                    let mut x = h.lock().unwrap();
                    for pid in x.runs.values() {
                        if *pid > 0 {
                            unsafe {
                                libc::kill(-*pid, libc::SIGKILL);
                            }
                        }
                    }
                    x.displays.clear();
                }
            });
    }
    Ok(())
}
#[cfg(test)]
mod tests;
