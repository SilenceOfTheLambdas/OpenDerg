//! Puts the files an agent creates or changes on the project canvas, and serves
//! them to the sandboxed preview.
use super::*;

/// New cards per pass. An unpacked asset pack should not bury the board.
const LIMIT: usize = 40;

fn ignored(path: &str) -> bool {
    path.ends_with(".import") || path.ends_with(".uid") || path.starts_with(".godot/")
}

/// Remember the worktree as it is, so the next pass only reports what follows.
pub fn begin(h: &Shared, t: &Task) {
    if let Ok(tree) = project::snapshot(t) {
        h.lock().unwrap().baselines.insert(t.id.clone(), tree);
    }
}

pub fn publish(h: &Shared, id: &str) -> Result<()> {
    let (t, before) = {
        let x = h.lock().unwrap();
        let Some(before) = x.baselines.get(id).cloned() else {
            return Ok(());
        };
        (x.task(id)?.clone(), before)
    };
    let after = project::snapshot(&t)?;
    if after == before {
        return Ok(());
    }
    let changes = project::git(
        &t.path,
        &[
            "diff",
            "--name-status",
            "-z",
            "--no-renames",
            &before,
            &after,
        ],
    )?;
    let parts: Vec<_> = changes.split_terminator('\0').collect();

    let mut x = h.lock().unwrap();
    x.baselines.insert(id.into(), after);
    let dir = x.dir.clone();
    let mut board = x.data.boards.get(&t.root).cloned().unwrap_or_default();
    let (left, top) = board
        .items
        .iter()
        .find(|i| i["task"] == id && i["type"] == "frame")
        .map_or((60., 80.), |f| {
            let n = |key: &str| f[key].as_f64().unwrap_or(0.);
            (n("x"), n("y") + n("h") + 50.)
        });
    let (mut shown, mut added, mut skipped, mut touched) = (vec![], 0, 0, false);
    for pair in parts.chunks_exact(2) {
        let (status, path) = (pair[0], pair[1]);
        if ignored(path) {
            continue;
        }
        let existing = board
            .items
            .iter()
            .position(|i| i["task"] == id && i["file"] == path);
        if status == "D" {
            if let Some(index) = existing {
                board.items.remove(index);
                touched = true;
            }
            continue;
        }
        if existing.is_none() && added == LIMIT {
            skipped += 1;
            continue;
        }
        // Skips links that lead out of the worktree.
        let Ok(file) = project::file(&t.path, path) else {
            continue;
        };
        let image = file
            .metadata()
            .ok()
            .filter(|m| m.len() <= 24_000_000)
            .and_then(|_| fs::read(&file).ok())
            .and_then(|bytes| project::store(&dir, &bytes).ok());
        let index = existing.unwrap_or_else(|| {
            let slot = board
                .items
                .iter()
                .filter(|i| i["task"] == id && i["file"].is_string())
                .count();
            board.items.push(json!({
                "id": uid(), "task": id, "file": path, "text": path,
                "x": left + (slot % 2) as f64 * 260.,
                "y": top + (slot / 2) as f64 * 190.,
                "w": 240, "h": if image.is_some() { 170 } else { 120 },
            }));
            added += 1;
            board.items.len() - 1
        });
        let item = &mut board.items[index];
        item["type"] = json!(if image.is_some() { "image" } else { "file" });
        item["asset"] = json!(image);
        shown.push(path.to_owned());
        touched = true;
    }
    if !touched {
        return Ok(());
    }
    board.revision += 1;
    x.data.boards.insert(t.root.clone(), board);
    if !shown.is_empty() {
        x.msg(
            id,
            json!({"kind":"artifacts","files":shown,"skipped":skipped}),
        )?;
    }
    x.save()
}

fn decode(path: &str) -> Result<String> {
    let mut bytes = vec![];
    let mut rest = path.bytes();
    while let Some(b) = rest.next() {
        if b == b'%' {
            let hex = [
                rest.next().context("Bad path")?,
                rest.next().context("Bad path")?,
            ];
            bytes.push(u8::from_str_radix(std::str::from_utf8(&hex)?, 16)?);
        } else {
            bytes.push(b);
        }
    }
    Ok(String::from_utf8(bytes)?)
}

/// `/<task id>/<path in its worktree>`, as used by the preview frame.
pub fn resource(h: &Shared, uri: &str) -> Result<(&'static str, Vec<u8>)> {
    let path = decode(uri.trim_start_matches('/'))?;
    let (id, name) = path.split_once('/').context("Missing file")?;
    let root = h.lock().unwrap().task(id)?.path.clone();
    let file = project::file(&root, name)?;
    ensure!(file.metadata()?.len() <= 24_000_000, "File too large");
    let mime = match file.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    };
    Ok((mime, fs::read(file)?))
}

/// Agent-written pages may run scripts, but get no network and no app access.
pub const POLICY: &str = "sandbox allow-scripts; default-src 'none'; \
    script-src artifact: 'unsafe-inline'; style-src artifact: 'unsafe-inline'; \
    img-src artifact: data: blob:; media-src artifact: data: blob:; \
    font-src artifact: data:; connect-src 'none'; form-action 'none'; base-uri 'none'";
