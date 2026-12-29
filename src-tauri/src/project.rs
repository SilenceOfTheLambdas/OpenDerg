use super::*;
pub fn git(path: &Path, args: &[&str]) -> Result<String> {
    Ok(output(Command::new("git").current_dir(path).args(args))?
        .trim_end()
        .into())
}
pub fn file(dir: &Path, name: &str) -> Result<PathBuf> {
    let p = dir.join(name).canonicalize()?;
    ensure!(
        p.starts_with(dir.canonicalize()?) && p.is_file(),
        "File outside project"
    );
    Ok(p)
}
pub fn put(x: &Hub, bytes: &[u8]) -> Result<String> {
    store(&x.dir, bytes)
}
pub fn store(dir: &Path, bytes: &[u8]) -> Result<String> {
    ensure!(bytes.len() <= 24_000_000, "Image exceeds 24 MB");
    let ext = if bytes.starts_with(b"\x89PNG") {
        "png"
    } else if bytes.starts_with(b"\xff\xd8") {
        "jpg"
    } else if bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else {
        bail!("Use PNG, JPEG, GIF or WebP")
    };
    let key = format!("{}.{ext}", uid());
    fs::write(dir.join("assets").join(&key), bytes)?;
    Ok(key)
}
pub fn asset(x: &Hub, a: &V) -> Result<V> {
    if let Some(data) = a["data"].as_str() {
        return Ok(json!(put(x, &B64.decode(data)?)?));
    }
    let key = s(&a["key"]);
    let path = file(&x.dir.join("assets"), key)?;
    if a["import"] == true {
        let t = x.task(s(&a["id"]))?;
        ensure!(!t.merged && !t.archived, "Task closed");
        let dest = t.path.join(path.file_name().unwrap());
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dest)?
            .write_all(&fs::read(path)?)?;
        return Ok(json!(key));
    }
    let ext = key.rsplit('.').next().unwrap();
    Ok(json!(format!(
        "data:image/{};base64,{}",
        if ext == "jpg" { "jpeg" } else { ext },
        B64.encode(fs::read(path)?)
    )))
}
fn init(root: &Path, template: &str) -> Result<()> {
    ensure!(
        !root.exists() || root.read_dir()?.next().is_none(),
        "Choose an empty directory"
    );
    fs::create_dir_all(root)?;
    let scene = if template == "empty" {
        ""
    } else {
        "run/main_scene=\"res://main.tscn\""
    };
    fs::write(root.join("project.godot"),format!("config_version=5\n\n[application]\nconfig/name={}\n{scene}\n\n[rendering]\nrenderer/rendering_method=\"gl_compatibility\"\n",json!(root.file_name().context("Choose a folder")?.to_string_lossy())))?;
    if !scene.is_empty() {
        let node = if template == "3D" { "Node3D" } else { "Node2D" };
        fs::write(
            root.join("main.tscn"),
            format!("[gd_scene format=3]\n\n[node name=\"Main\" type=\"{node}\"]\n"),
        )?;
    }
    fs::write(root.join(".gitignore"), ".godot/\n.export/\n")?;
    Ok(())
}
pub fn snapshot(t: &Task) -> Result<String> {
    let temp = tempfile::tempdir()?;
    let index = temp.path().join("index");
    let call = |args: &[&str]| -> Result<String> {
        Ok(output(
            Command::new("git")
                .current_dir(&t.path)
                .env("GIT_INDEX_FILE", &index)
                .args(args),
        )?
        .trim()
        .into())
    };
    call(&["read-tree", &t.from])?;
    call(&[
        "add",
        "-A",
        "--",
        ".",
        ":(exclude,glob)**/.godot/**",
        ":(exclude,glob)**/addons/openderg_bridge/**",
    ])?;
    // Strip only the managed plugin entry from the proposed commit.
    if t.path.join("project.godot").is_file() {
        let raw = fs::read_to_string(file(&t.path, "project.godot")?)?;
        if raw.contains(live::PLUGIN) || raw.contains(live::AUTOLOAD) {
            let clean = live::strip(&raw);
            let path = temp.path().join("config");
            fs::write(&path, clean)?;
            let blob = call(&["hash-object", "-w", path.to_str().unwrap()])?;
            call(&[
                "update-index",
                "--add",
                "--cacheinfo",
                "100644",
                &blob,
                "project.godot",
            ])?;
        }
    }
    call(&["write-tree"])
}
pub fn changed(t: &Task) -> bool {
    snapshot(t).is_ok_and(|tree| {
        git(&t.path, &["rev-parse", &format!("{}^{{tree}}", t.from)])
            .as_ref()
            .ok()
            != Some(&tree)
    })
}
fn merge(t: &Task, review: &str) -> Result<()> {
    ensure!(
        git(&t.root, &["branch", "--show-current"])? == t.base,
        "Return to the original base branch"
    );
    ensure!(
        git(&t.root, &["status", "--porcelain"])?.is_empty(),
        "Commit or stash base changes first"
    );
    let tree = snapshot(t)?;
    ensure!(
        tree == review,
        "Changes have moved. Refresh and review again"
    );
    let identified = |args: &[&str]| -> Result<String> {
        let mut flags = vec![];
        for (key, fallback) in [
            ("user.name", "user.name=OpenDerg"),
            ("user.email", "user.email=studio@localhost"),
        ] {
            if git(&t.root, &["config", "--get", key]).is_err() {
                flags.extend(["-c", fallback]);
            }
        }
        flags.extend(args);
        git(&t.root, &flags)
    };
    let commit = identified(&[
        "commit-tree",
        &tree,
        "-p",
        &t.from,
        "-m",
        &format!("OpenDerg: {}", t.name),
    ])?;
    if let Err(e) = identified(&["merge", "--no-edit", &commit]) {
        if git(&t.root, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok() {
            git(&t.root, &["merge", "--abort"])?;
        }
        bail!("Merge failed. Worktree preserved. {e}")
    }
    Ok(())
}
pub fn terminal(h: &Shared, id: &str, command: &str) -> Result<V> {
    let mut c = Command::new("sh");
    {
        let x = h.lock().unwrap();
        let t = x.task(id)?;
        ensure!(!t.merged && !t.archived, "Task closed");
        c.current_dir(&t.path);
        if let Some(d) = x.displays.get(id) {
            d.env(&mut c);
        }
    }
    let o = c.args(["-c", command]).output()?;
    Ok(json!(format!(
        "{}{}",
        String::from_utf8_lossy(&o.stdout),
        String::from_utf8_lossy(&o.stderr)
    )))
}
pub fn handle(x: &mut Hub, op: &str, a: &V) -> Result<V> {
    let id = s(&a["id"]);
    if op == "project" {
        let root = PathBuf::from(s(&a["root"]));
        ensure!(root.is_absolute(), "Choose an absolute project path");
        let new = !s(&a["template"]).is_empty();
        if new {
            init(&root, s(&a["template"]))?;
        }
        let root = root.canonicalize()?;
        file(&root, "project.godot").context("Choose a Godot project folder")?;
        if !root.join(".git").exists() {
            ensure!(
                new || a["init"] == true,
                "Git initialization requires confirmation"
            );
            git(&root, &["init", "-b", "main"])?;
            git(&root, &["add", "--", ".", ":(exclude,glob)**/.godot/**"])?;
            git(
                &root,
                &[
                    "-c",
                    "user.name=OpenDerg",
                    "-c",
                    "user.email=studio@localhost",
                    "commit",
                    "-m",
                    "Initial Godot project",
                ],
            )?;
        }
        git(&root, &["rev-parse", "HEAD"]).context("Commit a baseline first")?;
        if !x.data.projects.contains(&root) {
            x.data.projects.push(root.clone())
        }
        x.save()?;
        return Ok(json!(root));
    }
    if op == "task" {
        let root = PathBuf::from(s(&a["root"]));
        ensure!(x.data.projects.contains(&root), "Unknown project");
        let base = git(&root, &["branch", "--show-current"])?;
        ensure!(!base.is_empty(), "Check out a branch first");
        let from = git(&root, &["rev-parse", "HEAD"])?;
        let key = uid();
        let branch = format!("derg/{}", &key[..10]);
        let path = x.dir.join("tasks").join(&key);
        git(
            &root,
            &[
                "worktree",
                "add",
                "-b",
                &branch,
                path.to_str().unwrap(),
                &from,
            ],
        )?;
        let board = x.data.boards.entry(root.clone()).or_default();
        board.revision += 1;
        board.items.push(json!({"id":uid(),"task":key,"type":"frame","x":60+board.items.iter().filter(|v|v["type"]=="frame").count()*580,"y":80,"w":520,"h":320,"text":a["name"]}));
        x.data.tasks.push(Task {
            id: key.clone(),
            name: s(&a["name"]).into(),
            provider: s(&a["provider"]).into(),
            model: s(&a["model"]).into(),
            path,
            root,
            branch,
            base,
            from,
            status: "ready".into(),
            updated: now(),
            ..Default::default()
        });
        x.save()?;
        return Ok(json!(key));
    }
    let t = x.task(id)?.clone();
    match op {
        "files" => {
            return Ok(json!(git(
                &t.path,
                &["ls-files", "-co", "--exclude-standard", "-z"]
            )?
            .split_terminator('\0')
            .filter(|p| !p.starts_with(".godot/") && !p.starts_with("addons/openderg_bridge/"))
            .collect::<Vec<_>>()))
        }
        "read" => {
            let path = file(&t.path, s(&a["file"]))?;
            ensure!(path.metadata()?.len() <= 24_000_000, "File too large");
            let audio = match path.extension().and_then(|e| e.to_str()) {
                Some("wav") => Some("wav"),
                Some("ogg") => Some("ogg"),
                Some("mp3") => Some("mpeg"),
                _ => None,
            };
            let bytes = fs::read(path)?;
            if let Some(kind) = audio {
                return Ok(
                    json!({"audio":format!("data:audio/{kind};base64,{}",B64.encode(bytes))}),
                );
            }
            if let Ok(key) = put(x, &bytes) {
                return Ok(json!({"asset":key}));
            }
            ensure!(bytes.len() < 2_000_000, "Text preview exceeds 2 MB");
            return Ok(json!({"text":String::from_utf8(bytes)?}));
        }
        "merge" | "archive" | "discard" => {
            ensure!(
                !x.runs.contains_key(id) && t.queue.is_none() && !x.has_display(id),
                "Stop the task and close Live first"
            );
            if op == "merge" {
                ensure!(!t.merged, "Already merged");
                merge(&t, s(&a["tree"]))?;
                checkpoint::forget(&t);
                x.edit(id)?.followups.clear();
                let t = x.edit(id)?;
                t.merged = true;
                t.status = "ready".into()
            }
            if op == "archive" {
                x.edit(id)?.archived = !t.archived
            }
            if op == "discard" {
                ensure!(a["confirm"] == t.name, "Type the task name");
                git(
                    &t.root,
                    &["worktree", "remove", "--force", t.path.to_str().unwrap()],
                )?;
                git(&t.root, &["branch", "-D", &t.branch])?;
                checkpoint::forget(&t);
                x.data.tasks.retain(|t| t.id != id);
                if let Some(board) = x.data.boards.get_mut(&t.root) {
                    board
                        .items
                        .retain(|i| i["task"] != id || !i["file"].is_string());
                    board.revision += 1;
                }
            }
        }
        _ => bail!("Unknown command"),
    }
    x.save()?;
    Ok(V::Null)
}

// Read immutable Git objects for both halves. Never compare a reviewed snapshot
// with the agent's potentially newer working copy.
fn preview(t: &Task, tree: &str, path: &str) -> Result<V> {
    let spec = format!("{tree}:{path}");
    let Ok(size) = git(&t.path, &["cat-file", "-s", &spec]) else {
        return Ok(V::Null);
    };
    ensure!(
        size.parse::<usize>()? <= 24_000_000,
        "Preview exceeds 24 MB"
    );
    let out = Command::new("git")
        .current_dir(&t.path)
        .args(["cat-file", "blob", &spec])
        .output()?;
    ensure!(out.status.success(), "Unable to read snapshot");
    let bytes = out.stdout;
    if path.ends_with(".tscn") {
        ensure!(bytes.len() <= 2_000_000, "Scene exceeds 2 MB");
        return Ok(json!(String::from_utf8(bytes)?));
    }
    let mime = if bytes.starts_with(b"\x89PNG") {
        "png"
    } else if bytes.starts_with(b"\xff\xd8") {
        "jpeg"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.get(8..12) == Some(b"WEBP") {
        "webp"
    } else {
        bail!("Unsupported image format")
    };
    Ok(json!(format!(
        "data:image/{mime};base64,{}",
        B64.encode(bytes)
    )))
}
pub fn review(t: &Task, a: &V) -> Result<V> {
    let tree = snapshot(t)?;
    if let Some(file) = a["file"].as_str() {
        ensure!(tree == a["tree"], "Changes have moved. Refresh the review.");
        ensure!(
            !file.is_empty() && !file.starts_with('/') && !file.split('/').any(|p| p == ".."),
            "Invalid review path"
        );
        return Ok(json!({"before":preview(t,&t.from,file)?,"after":preview(t,&tree,file)?}));
    }
    let diff = git(
        &t.path,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            &t.from,
            &tree,
        ],
    )?;
    let output = git(
        &t.path,
        &[
            "diff",
            "--name-status",
            "-z",
            "--no-renames",
            &t.from,
            &tree,
        ],
    )?;
    let parts: Vec<_> = output.split_terminator('\0').collect();
    let entries: Vec<_> = parts
        .chunks_exact(2)
        .map(|f| json!({"status":f[0],"path":f[1]}))
        .collect();
    Ok(json!({"tree":tree,"diff":diff,"entries":entries}))
}
