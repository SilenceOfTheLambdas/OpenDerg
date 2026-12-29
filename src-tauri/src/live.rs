use super::*;
use futures_util::{SinkExt, StreamExt};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_tungstenite::tungstenite::{
    handshake::server::{Request, Response},
    Message,
};
pub const PLUGIN: &str = "res://addons/openderg_bridge/plugin.cfg";
pub const AUTOLOAD: &str = r#"OpenDergRuntimeProbe="res://addons/openderg_bridge/runtime.gd""#;
fn add_probe(config: &mut String) -> Result<()> {
    ensure!(
        !config
            .lines()
            .any(|line| line.trim_start().starts_with("OpenDergRuntimeProbe=")),
        "Reserved autoload name is already taken"
    );
    if let Some(pos) = config.find("[autoload]") {
        config.insert_str(pos + "[autoload]".len(), &format!("\n{AUTOLOAD}"));
    } else {
        config.push_str(&format!("\n[autoload]\n\n{AUTOLOAD}\n"))
    }
    Ok(())
}
pub fn engine(x: &Hub) -> &str {
    let p = s(&x.data.settings["godot"]);
    if p.is_empty() {
        "godot"
    } else {
        p
    }
}
pub fn strip(raw: &str) -> String {
    let quoted = format!("\"{PLUGIN}\"");
    let mut config = raw.replace(&format!("\n{AUTOLOAD}"), "");
    if let Some(pos) = config.find("\n[autoload]") {
        let rest = &config[pos + "\n[autoload]".len()..];
        if rest.trim().is_empty() || rest.trim_start().starts_with('[') {
            config.replace_range(
                pos..pos + "\n[autoload]".len() + rest.len() - rest.trim_start().len(),
                "\n",
            )
        }
    }
    config
        .replace(&format!(", {quoted}"), "")
        .replace(&format!("{quoted}, "), "")
        .replace(&quoted, "")
        .replace("\n[editor_plugins]\n\nenabled=PackedStringArray()\n", "")
}
struct Managed {
    path: PathBuf,
    original: String,
    modified: String,
}
const FILES: [&str; 7] = [
    "bridge.gd",
    "bridge.gd.uid",
    "plugin.cfg",
    "diagnostics.gd",
    "diagnostics.gd.uid",
    "runtime.gd",
    "runtime.gd.uid",
];
fn remove_plugin(dir: &Path) {
    for f in FILES {
        let _ = fs::remove_file(dir.join(f));
    }
    let _ = fs::remove_dir(dir);
}
/// Clear what a crashed run left in the worktree, whichever version wrote it.
fn remove_leftover(root: &Path, dir: &Path) -> Result<()> {
    if dir.is_symlink() {
        return Ok(());
    }
    if dir.exists() {
        let ours = fs::read_to_string(dir.join("plugin.cfg")).is_ok_and(|cfg| {
            ["name=\"OpenDerg\"", "author=\"OpenDerg\""]
                .iter()
                .all(|line| cfg.lines().any(|l| l == *line))
        });
        if !ours {
            return Ok(());
        }
        remove_plugin(dir);
    }
    let path = project::file(root, "project.godot")?;
    let config = fs::read_to_string(&path)?;
    if config.contains(PLUGIN) || config.contains(AUTOLOAD) {
        // Without the trailing blank line, so the file does not show as changed.
        fs::write(path, format!("{}\n", strip(&config).trim_end()))?;
    }
    Ok(())
}
impl Managed {
    fn install(p: &Path) -> Result<Self> {
        let dir = p.join("addons");
        fs::create_dir_all(&dir)?;
        ensure!(
            dir.canonicalize()?.starts_with(p),
            "External addons directory"
        );
        let dir = dir.join("openderg_bridge");
        remove_leftover(p, &dir)?;
        let original = fs::read_to_string(project::file(p, "project.godot")?)?;
        ensure!(
            !original.contains(PLUGIN),
            "Conflicting plugin entry in project.godot"
        );
        let mut modified = original.clone();
        if let Some(pos) = modified.find("[editor_plugins]") {
            let tail = &modified[pos..];
            let section = tail.split("\n[").next().unwrap();
            if let Some(i) = section.find("enabled=PackedStringArray(") {
                let idx = pos + i + "enabled=PackedStringArray(".len();
                let sep = if modified[idx..].starts_with(')') {
                    ""
                } else {
                    ", "
                };
                modified.insert_str(idx, &format!("\"{PLUGIN}\"{sep}"));
            } else {
                ensure!(
                    !section.contains("enabled="),
                    "Unsupported plugin configuration"
                );
                modified.insert_str(
                    pos + 16,
                    &format!("\nenabled=PackedStringArray(\"{PLUGIN}\")"),
                );
            }
        } else {
            modified.push_str(&format!(
                "\n[editor_plugins]\n\nenabled=PackedStringArray(\"{PLUGIN}\")\n"
            ));
        }
        add_probe(&mut modified)?;
        fs::create_dir(&dir).context("Managed plugin path already exists")?;
        let m = Self {
            path: p.into(),
            original,
            modified,
        };
        fs::write(
            dir.join("plugin.cfg"),
            include_str!("../../godot/plugin.cfg"),
        )?;
        fs::write(dir.join("bridge.gd"), include_str!("../../godot/bridge.gd"))?;
        fs::write(
            dir.join("runtime.gd"),
            include_str!("../../godot/runtime.gd"),
        )?;
        fs::write(
            dir.join("diagnostics.gd"),
            include_str!("../../godot/diagnostics.gd"),
        )?;
        fs::write(p.join("project.godot"), &m.modified)?;
        Ok(m)
    }
}
impl Drop for Managed {
    fn drop(&mut self) {
        if let Ok(p) = project::file(&self.path, "project.godot") {
            if let Ok(raw) = fs::read_to_string(&p) {
                if raw.contains(PLUGIN) || raw.contains(AUTOLOAD) {
                    let _ = fs::write(
                        p,
                        if raw == self.modified {
                            self.original.clone()
                        } else {
                            strip(&raw)
                        },
                    );
                }
            }
        }
        let dir = self.path.join("addons/openderg_bridge");
        if dir.canonicalize().is_ok_and(|d| d.starts_with(&self.path)) {
            remove_plugin(&dir);
        }
    }
}
/// Set on everything started in a private display, and inherited by whatever
/// that starts. Godot runs the game in a new session, so neither killing the
/// editor nor its process group reaches it.
const MARK: &str = "OPENDERG_DISPLAY";

/// Kill every process whose mark, "<app pid>:<display>", matches.
fn reap(matches: impl Fn(&str) -> bool) {
    let prefix = format!("{MARK}=");
    for entry in fs::read_dir("/proc").into_iter().flatten().flatten() {
        let Ok(pid) = entry.file_name().to_string_lossy().parse::<i32>() else {
            continue;
        };
        // Unreadable for other users' processes, which are never ours.
        let Ok(env) = fs::read(entry.path().join("environ")) else {
            continue;
        };
        let ours = env
            .split(|b| *b == 0)
            .filter_map(|v| std::str::from_utf8(v).ok()?.strip_prefix(&prefix))
            .any(&matches);
        if ours {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
            }
        }
    }
}

/// Games left running by an OpenDerg that was killed or crashed.
pub fn reap_orphans() {
    reap(|mark| {
        mark.split(':')
            .next()
            .is_some_and(|app| !Path::new("/proc").join(app).exists())
    });
}

pub struct Display {
    tmp: tempfile::TempDir,
    number: String,
    children: Vec<Child>,
    url: String,
    token: String,
    port: u16,
    relay: Option<tokio::task::JoinHandle<()>>,
    plugin: Option<Managed>,
    software: bool,
}
impl Drop for Display {
    fn drop(&mut self) {
        if let Some(r) = &self.relay {
            r.abort()
        }
        for p in self.children.iter_mut().rev() {
            let _ = p.kill();
            let _ = p.wait();
        }
        let mark = self.mark();
        reap(|m| m == mark);
        // A killed X server leaves its socket behind, using up display numbers.
        if let Some(server) = self.children.first() {
            let n = self.number.trim_start_matches(':');
            let lock = format!("/tmp/.X{n}-lock");
            if fs::read_to_string(&lock).is_ok_and(|pid| pid.trim() == server.id().to_string()) {
                let _ = fs::remove_file(format!("/tmp/.X11-unix/X{n}"));
                let _ = fs::remove_file(lock);
            }
        }
    }
}
impl Display {
    fn mark(&self) -> String {
        format!("{}:{}", std::process::id(), self.token)
    }
    pub fn env(&self, c: &mut Command) {
        c.env(MARK, self.mark())
            .env("DISPLAY", &self.number)
            .env("XAUTHORITY", self.tmp.path().join("auth"))
            .env_remove("WAYLAND_DISPLAY")
            .env_remove("GDK_BACKEND")
            .env_remove("QT_QPA_PLATFORM")
            .env("XDG_SESSION_TYPE", "x11");
    }
    fn start(&mut self, mut c: Command) -> Result<()> {
        self.env(&mut c);
        let log = fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(self.tmp.path().join("log"))?;
        unsafe {
            c.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM);
                Ok(())
            });
        }
        self.children.push(
            c.stderr(log.try_clone()?)
                .stdout(log)
                .spawn()
                .with_context(|| format!("Start {:?}", c.get_program()))?,
        );
        Ok(())
    }
    fn logs(&self) -> String {
        use std::io::{Seek, SeekFrom};
        let mut b = vec![];
        if let Ok(mut f) = fs::File::open(self.tmp.path().join("log")) {
            if let Ok(meta) = f.metadata() {
                let _ = f.seek(SeekFrom::Start(meta.len().saturating_sub(30000)));
            }
            let _ = f.take(30000).read_to_end(&mut b);
        }
        String::from_utf8_lossy(&b).into()
    }
    fn tool(&self, args: &[&str]) -> Result<String> {
        let mut c = Command::new("xdotool");
        self.env(&mut c);
        output(c.args(args))
    }
}
async fn relay(listener: std::net::TcpListener, path: PathBuf, secret: String) -> Result<()> {
    let listener = tokio::net::TcpListener::from_std(listener)?;
    while let Ok((tcp, _)) = listener.accept().await {
        let secret = secret.clone();
        let path = path.clone();
        tokio::spawn(async move {
            let mut ws =
                tokio_tungstenite::accept_hdr_async(tcp, move |req: &Request, resp: Response| {
                    if req.uri().path() == secret {
                        Ok(resp)
                    } else {
                        Err(tokio_tungstenite::tungstenite::http::Response::builder()
                            .status(403)
                            .body(None)
                            .unwrap())
                    }
                })
                .await?;
            let mut sock = tokio::net::UnixStream::connect(path).await?;
            let mut bytes = vec![0; 65536];
            loop {
                tokio::select! {
                msg=ws.next()=>match msg{Some(Ok(Message::Binary(data)))=>sock.write_all(&data).await?,Some(Ok(Message::Ping(_)))=>{},_=>break},
                n=sock.read(&mut bytes)=>{let n=n?;if n==0{break}ws.send(Message::binary(bytes[..n].to_vec())).await?;}
                }
            }
            Ok::<_, anyhow::Error>(())
        });
    }
    Ok(())
}
pub fn launch(h: &Shared, id: &str, a: &V) -> Result<V> {
    // One launch at a time, so two never pick the same display number. Starting
    // takes seconds, and the hub stays unlocked meanwhile.
    static LAUNCHING: Mutex<()> = Mutex::new(());
    let _one = LAUNCHING.lock().unwrap_or_else(|e| e.into_inner());
    let (t, godot, taken, runtime) = {
        let mut x = h.lock().unwrap();
        if x.displays.contains_key(id) {
            return info(&mut x, id, a);
        }
        let t = x.task(id)?.clone();
        ensure!(!t.archived && !t.merged, "Task is closed");
        let taken: Vec<String> = x.displays.values().map(|d| d.number.clone()).collect();
        x.launching.insert(id.into());
        (t, engine(&x).to_owned(), taken, x.runtime.clone())
    };
    let started = start(&t, &godot, &taken, &runtime, a);
    let mut x = h.lock().unwrap();
    x.launching.remove(id);
    x.displays.insert(id.into(), started?);
    info(&mut x, id, a)
}
/// Make the embedded game fill the Game tab, unless this task's editor already
/// has a preference.
fn fill_game_view(root: &Path) -> Result<()> {
    let dir = root.join(".godot/editor");
    fs::create_dir_all(&dir)?;
    ensure!(
        dir.canonicalize()?.starts_with(root.canonicalize()?),
        "External .godot directory"
    );
    let path = dir.join("project_metadata.cfg");
    let old = fs::read_to_string(&path).unwrap_or_default();
    let new = game_view(&old);
    if new != old {
        fs::write(path, new)?;
    }
    Ok(())
}
fn game_view(config: &str) -> String {
    let mut out = config.to_owned();
    if !out.lines().any(|l| l.trim() == "[game_view]") {
        out.push_str("\n[game_view]\n\n");
    }
    // 1 keeps the game's aspect ratio while filling the space.
    for (key, value) in [("embed_on_play", "true"), ("embed_size_mode", "1")] {
        if !config.lines().any(|l| l.starts_with(&format!("{key}="))) {
            let at = out.find("[game_view]").unwrap() + "[game_view]".len();
            out.insert_str(at, &format!("\n{key}={value}"));
        }
    }
    out
}
#[test]
fn game_view_keeps_an_existing_choice() {
    let new = game_view("[other]\n\na=1\n");
    assert!(new.contains("a=1") && new.contains("embed_size_mode=1"));
    assert_eq!(game_view(&new), new);
    let chosen = "[game_view]\n\nembed_size_mode=0\nembed_on_play=false\n";
    assert_eq!(game_view(chosen), chosen);
}
fn start(
    t: &Task,
    engine: &str,
    taken: &[String],
    runtime: &tokio::runtime::Handle,
    a: &V,
) -> Result<Display> {
    let tmp = tempfile::tempdir()?;
    let path = tmp.path();
    let sock = path.join("rfb");
    let n = (110..500)
        .find(|n| {
            !Path::new(&format!("/tmp/.X11-unix/X{n}")).exists()
                && !taken.contains(&format!(":{n}"))
        })
        .context("No available display")?;
    let number = format!(":{n}");
    let auth = path.join("auth");
    fs::File::create(&auth)?;
    output(
        Command::new("xauth")
            .arg("-f")
            .arg(&auth)
            .args(["add", &number, ".", &uid()]),
    )?;
    let server = std::net::TcpListener::bind("127.0.0.1:0")?;
    server.set_nonblocking(true)?;
    let secret = format!("/{}", uid());
    let url = format!("ws://{}{secret}", server.local_addr()?);
    let port = std::net::TcpListener::bind("127.0.0.1:0")?
        .local_addr()?
        .port();
    let mut d = Display {
        tmp,
        number,
        children: vec![],
        token: uid(),
        port,
        url,
        relay: None,
        plugin: None,
        software: a["software"] == true || !Path::new("/dev/dri").exists(),
    };
    let mut xv = Command::new("Xvnc");
    let size = match s(&a["size"]) {
        "1920x1080" => "1920x1080",
        "1600x900" => "1600x900",
        _ => "1280x720",
    };
    xv.args([
        d.number.as_str(),
        "-geometry",
        size,
        "-depth",
        "24",
        "-SecurityTypes",
        "None",
        "-rfbport",
        "-1",
        "-nolisten",
        "tcp",
        "-FrameRate",
        if a["fps"] == 30 { "30" } else { "60" },
        "-auth",
    ])
    .arg(auth)
    .arg("-rfbunixpath")
    .arg(&sock);
    d.start(xv)?;
    for _ in 0..80 {
        if sock.exists() && d.tool(&["getdisplaygeometry"]).is_ok() {
            break;
        }
        thread::sleep(Duration::from_millis(40))
    }
    ensure!(
        sock.exists() && d.children[0].try_wait()?.is_none(),
        "Virtual display failed: {}",
        d.logs()
    );
    d.start(Command::new("openbox"))?;
    d.plugin = Some(Managed::install(&t.path)?);
    // The editor works without it, so a failure here must not stop the launch.
    let _ = fill_game_view(&t.path);
    let mut godot = Command::new(engine);
    godot
        .current_dir(&t.path)
        .args([
            "--editor",
            "--display-driver",
            "x11",
            "--path",
            ".",
            "--max-fps",
            "60",
        ])
        .env("OPENDERG_TOKEN", &d.token)
        .env("OPENDERG_PORT", port.to_string());
    if d.software {
        godot
            .args(["--rendering-method", "gl_compatibility"])
            .env("LIBGL_ALWAYS_SOFTWARE", "1");
    }
    d.start(godot)?;
    d.relay = Some(runtime.spawn(async move {
        let _ = relay(server, sock, secret).await;
    }));
    Ok(d)
}
pub fn info(x: &mut Hub, id: &str, a: &V) -> Result<V> {
    let Some(d) = x.displays.get_mut(id) else {
        return Ok(V::Null);
    };
    if let Some(n) = a["window"].as_u64() {
        d.tool(&["windowactivate", &n.to_string()])?;
    }
    let dead = d.children.last_mut().unwrap().try_wait()?.is_some();
    let logs = d.logs();
    let software = d.software || logs.contains("llvmpipe") || logs.contains("softpipe");
    Ok(
        json!({"software":software,"url":d.url,"logs":logs,"dead":dead,"windows":if a["list"]==true{windows(d)}else{json!([])}}),
    )
}
fn windows(d: &Display) -> V {
    let ids = d
        .tool(&["search", "--onlyvisible", "--name", "."])
        .unwrap_or_default();
    json!(ids
        .lines()
        .filter_map(|i| Some(
            json!({"id":i.parse::<u64>().ok()?,"title":d.tool(&["getwindowname",i]).ok()?.trim()})
        ))
        .collect::<Vec<_>>())
}
pub fn call(h: &Shared, id: &str, a: &V) -> Result<V> {
    let gate = h
        .lock()
        .unwrap()
        .gates
        .entry(id.into())
        .or_default()
        .clone();
    let _guard = gate.lock().unwrap();
    let (port, token) = {
        let x = h.lock().unwrap();
        let t = x.task(id)?;
        if a["agent"] == true {
            ensure!(
                x.runs.contains_key(id) && !matches!(t.status.as_str(), "control" | "stopping"),
                "User in control"
            )
        }
        let d = x
            .displays
            .get(id)
            .context("Launch Godot in the Live tab first")?;
        match s(&a["action"]) {
            "list_windows" => return Ok(windows(d)),
            "get_errors" => return Ok(json!(d.logs())),
            "click" => {
                return Ok(json!(d.tool(&[
                    "mousemove",
                    &a["x"].to_string(),
                    &a["y"].to_string(),
                    "click",
                    "1"
                ])?))
            }
            "type" => return Ok(json!(d.tool(&["type", "--", s(&a["text"])])?)),
            "key" => return Ok(json!(d.tool(&["key", "--", s(&a["key"])])?)),
            "capture_window" | "screenshot" => {
                let mut c = Command::new("import");
                d.env(&mut c);
                c.args([
                    "-silent",
                    "-window",
                    &a["window"]
                        .as_u64()
                        .map(|i| i.to_string())
                        .unwrap_or("root".into()),
                ]);
                if a["thumbnail"] == true {
                    c.args(["-resize", "240x"]);
                }
                let o = c.arg("png:-").output()?;
                ensure!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
                if a["agent"] == true || a["thumbnail"] == true {
                    return Ok(json!({"image":B64.encode(o.stdout)}));
                }
                return Ok(json!(project::put(&x, &o.stdout)?));
            }
            _ => (d.port, d.token.clone()),
        }
    };
    let mut sock = std::net::TcpStream::connect(("127.0.0.1", port))
        .context("Godot editor bridge is starting or unavailable")?;
    sock.set_read_timeout(Some(Duration::from_secs(5)))?;
    writeln!(sock, "{}", json!({"token":token,"args":a}))?;
    let mut line = String::new();
    BufReader::new(sock).read_line(&mut line)?;
    let r: V = serde_json::from_str(&line)?;
    ensure!(r["error"].is_null(), "{}", r["error"]);
    Ok(r["result"].clone())
}

#[test]
fn reaps_processes_that_left_their_parent() -> Result<()> {
    let mark = format!("{}:{}", std::process::id(), uid());
    // Like Godot's game: a new session that outlives whatever started it.
    let pid: u32 = output(
        Command::new("sh")
            .args(["-c", "setsid sleep 60 >/dev/null 2>&1 & echo $!"])
            .env(MARK, &mark),
    )?
    .trim()
    .parse()?;
    let alive =
        || fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|s| !s.contains(") Z"));
    thread::sleep(Duration::from_millis(100));
    assert!(alive());
    reap_orphans();
    assert!(alive(), "The app that started it is still running");
    reap(|m| m == mark);
    thread::sleep(Duration::from_millis(200));
    assert!(!alive());
    Ok(())
}

#[test]
fn a_crashed_run_does_not_block_the_next() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path().canonicalize()?;
    let config = root.join("project.godot");
    let base = "config_version=5\n\n[application]\nconfig/name=\"g\"\n";
    fs::write(&config, base)?;
    let dir = root.join("addons/openderg_bridge");
    // Killed without cleaning up, then updated: the old script differs.
    std::mem::forget(Managed::install(&root)?);
    fs::write(dir.join("bridge.gd"), "# an older version")?;
    drop(Managed::install(&root)?);
    assert_eq!(fs::read_to_string(&config)?, base);
    assert!(!dir.exists());
    // The entry alone, without the files it names.
    std::mem::forget(Managed::install(&root)?);
    fs::remove_dir_all(&dir)?;
    drop(Managed::install(&root)?);
    assert_eq!(fs::read_to_string(&config)?, base);
    // Someone else's folder of the same name is left alone.
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("plugin.cfg"), "[plugin]\nname=\"Mine\"\n")?;
    assert!(Managed::install(&root).is_err());
    assert!(dir.join("plugin.cfg").exists());
    Ok(())
}
