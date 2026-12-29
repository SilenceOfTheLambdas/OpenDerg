//! Exports a task's game into app data and keeps it as a canvas card.
use super::*;

const PRESET: &str = r#"[preset.0]
name="OpenDerg"
platform="{platform}"
runnable=true
export_filter="all_resources"
include_filter=""
exclude_filter=""
export_path=""

[preset.0.options]
binary_format/embed_pck=true
binary_format/architecture="x86_64"
"#;

/// The name of the project's own preset for a platform, to keep its settings.
fn preset(config: &str, platform: &str) -> Option<String> {
    let wanted = format!("platform=\"{platform}\"");
    let mut name = None;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            name = None;
        } else if let Some(v) = line.strip_prefix("name=") {
            name = Some(v.trim_matches('"').to_owned());
        } else if line == wanted && name.is_some() {
            return name;
        }
    }
    None
}

pub fn create(h: &Shared, id: &str, target: &str) -> Result<V> {
    static BUILDING: Mutex<()> = Mutex::new(());
    let (platform, label, extension) = match target {
        "linux" => ("Linux", "Linux", "x86_64"),
        "windows" => ("Windows Desktop", "Windows", "exe"),
        _ => bail!("Choose Linux or Windows"),
    };
    let _one = BUILDING
        .try_lock()
        .map_err(|_| anyhow::anyhow!("A build is already running"))?;
    let (task, engine, dir) = {
        let x = h.lock().unwrap();
        (
            x.task(id)?.clone(),
            live::engine(&x).to_owned(),
            x.dir.clone(),
        )
    };
    ensure!(!task.merged && !task.archived, "Task is closed");

    // Export a copy, so neither the worktree nor an open editor is touched.
    let temp = tempfile::tempdir()?;
    let source = temp.path().join("source");
    fs::create_dir(&source)?;
    let tree = project::snapshot(&task)?;
    let index = temp.path().join("index");
    let prefix = format!("--prefix={}/", source.display());
    for args in [
        &["read-tree", tree.as_str()][..],
        &["checkout-index", "-a", prefix.as_str()],
    ] {
        output(
            Command::new("git")
                .current_dir(&task.path)
                .env("GIT_INDEX_FILE", &index)
                .args(args),
        )?;
    }
    let settings = fs::read_to_string(source.join("project.godot"))
        .context("This task has no Godot project")?;
    ensure!(
        settings.contains("run/main_scene="),
        "Set a main scene in Godot first (Project Settings → Application → Run)"
    );
    // Often Git-ignored, so read it from the worktree.
    let config = fs::read_to_string(task.path.join("export_presets.cfg")).unwrap_or_default();
    let (name, config) = match preset(&config, platform) {
        Some(name) => (name, config),
        None => ("OpenDerg".into(), PRESET.replace("{platform}", platform)),
    };
    fs::write(source.join("export_presets.cfg"), config)?;

    let game: String = task
        .root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let exe = format!(
        "{}.{extension}",
        if game.is_empty() { "game" } else { &game }
    );
    let build = uid();
    let out = dir.join("builds").join(&build);
    fs::create_dir_all(&out)?;
    let result = export(&engine, &source, &name, &out.join(&exe));
    if result.is_err() {
        let _ = fs::remove_dir_all(&out);
    }
    result?;
    let size: u64 = fs::read_dir(&out)?
        .filter_map(|f| f.ok()?.metadata().ok())
        .map(|m| m.len())
        .sum();

    let mut x = h.lock().unwrap();
    let board = x.data.boards.entry(task.root.clone()).or_default();
    let below = board
        .items
        .iter()
        .map(|i| i["y"].as_f64().unwrap_or(0.) + i["h"].as_f64().unwrap_or(0.))
        .fold(30., f64::max);
    let item = uid();
    board.items.push(json!({
        "id":item,"task":id,"type":"build","x":60,"y":below+50.,"w":280,"h":130,
        "exe":format!("{build}/{exe}"),
        "text":format!("{label} build\n{} · {} MB", task.name, size / 1_000_000),
    }));
    board.revision += 1;
    x.save()?;
    Ok(json!(item))
}

fn export(engine: &str, source: &Path, preset: &str, to: &Path) -> Result<()> {
    let run = |args: &[&str]| -> Result<(bool, String)> {
        let o = Command::new("timeout")
            .arg("900")
            .arg(engine)
            .args(["--headless", "--path"])
            .arg(source)
            .args(args)
            .output()
            .context("Cannot run Godot")?;
        let log =
            String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr);
        Ok((o.status.success(), log))
    };
    run(&["--import"])?;
    let (ok, log) = run(&["--export-release", preset, &to.to_string_lossy()])?;
    if ok && to.is_file() {
        return Ok(());
    }
    if log.contains("export template") {
        let version = run(&["--version"]).map(|v| v.1).unwrap_or_default();
        bail!(
            "Godot {} has no export templates installed. Install them for that version, or choose another Godot in Settings.",
            version.lines().next().unwrap_or("").trim()
        );
    }
    let errors: Vec<&str> = log.lines().filter(|l| l.contains("ERROR")).collect();
    bail!(
        "Export failed: {}",
        errors[errors.len().saturating_sub(4)..].join(" ")
    )
}

/// Acts on a build card: play it, show its folder, or delete it.
pub fn manage(h: &Shared, a: &V) -> Result<V> {
    let mut x = h.lock().unwrap();
    let root = x.task(s(&a["id"]))?.root.clone();
    let item = x
        .data
        .boards
        .get(&root)
        .and_then(|b| b.items.iter().find(|i| i["id"] == a["item"]))
        .filter(|i| i["type"] == "build")
        .context("Unknown build")?
        .clone();
    let builds = x.dir.join("builds");
    let exe = project::file(&builds, s(&item["exe"])).context("The build files are gone");
    let folder = exe
        .as_ref()
        .ok()
        .and_then(|e| e.parent().map(Path::to_owned));
    match s(&a["action"]) {
        "play" => {
            let exe = exe?;
            ensure!(
                exe.extension().is_some_and(|e| e == "x86_64"),
                "Only Linux builds can be played here"
            );
            spawn(Command::new(&exe).current_dir(exe.parent().unwrap()))?;
        }
        "folder" => {
            spawn(Command::new("xdg-open").arg(folder.context("The build files are gone")?))?
        }
        "delete" => {
            if let Some(folder) = folder {
                fs::remove_dir_all(folder)?;
            }
            let board = x.data.boards.get_mut(&root).unwrap();
            board.items.retain(|i| i["id"] != a["item"]);
            board.revision += 1;
            x.save()?;
        }
        _ => bail!("Unknown build action"),
    }
    Ok(V::Null)
}

fn spawn(c: &mut Command) -> Result<()> {
    let mut child = c
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .with_context(|| format!("Start {:?}", c.get_program()))?;
    thread::spawn(move || child.wait());
    Ok(())
}

#[test]
fn reuses_the_projects_preset() {
    let config = "[preset.0]\nname=\"Web\"\nplatform=\"Web\"\n[preset.1]\nname=\"Desktop\"\nplatform=\"Linux\"\n[preset.1.options]\n";
    assert_eq!(preset(config, "Linux").as_deref(), Some("Desktop"));
    assert_eq!(preset(config, "Windows Desktop"), None);
}
