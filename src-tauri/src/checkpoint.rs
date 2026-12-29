//! A snapshot of the worktree before each turn, so a turn can be rolled back.
//! Each is a commit held by a private ref, which keeps Git from collecting it.
use super::*;

fn prefix(id: &str) -> String {
    format!("refs/openderg/{id}/")
}

fn keep(t: &Task, name: &str, tree: &str) -> Result<String> {
    let commit = project::git(
        &t.path,
        &[
            "-c",
            "user.name=OpenDerg",
            "-c",
            "user.email=studio@localhost",
            "commit-tree",
            tree,
            "-m",
            "OpenDerg checkpoint",
        ],
    )?;
    let name = prefix(&t.id) + name;
    project::git(&t.path, &["update-ref", &name, &commit])?;
    Ok(commit)
}

/// Attach the current files to the user message that is about to run.
pub fn save(h: &Shared, t: &Task, message: &str) -> Result<()> {
    let commit = keep(t, message, &project::snapshot(t)?)?;
    let x = h.lock().unwrap();
    let mut m = x.get(message)?;
    m["checkpoint"] = json!(commit);
    x.msg(&t.id, m)?;
    Ok(())
}

pub fn forget(t: &Task) {
    let refs = project::git(
        &t.root,
        &["for-each-ref", "--format=%(refname)", &prefix(&t.id)],
    );
    for name in refs.unwrap_or_default().lines() {
        let _ = project::git(&t.root, &["update-ref", "-d", name]);
    }
}

/// Put the worktree back as it was before `message` ran. Ignored files are left
/// alone, and the replaced state is kept under the `before-restore` ref.
pub fn restore(h: &Shared, id: &str, message: &str) -> Result<()> {
    // Held throughout, so no turn or display can start halfway.
    let mut x = h.lock().unwrap();
    let t = x.task(id)?.clone();
    ensure!(!t.merged && !t.archived, "Task closed");
    ensure!(
        !x.runs.contains_key(id) && t.queue.is_none(),
        "Stop the agent first"
    );
    ensure!(!x.displays.contains_key(id), "Close Live first");
    let commit: String = x.db.query_row(
        "SELECT json_extract(body,'$.checkpoint') FROM chat WHERE id=? AND task=?",
        [message, id],
        |r| r.get(0),
    )?;
    let now = project::snapshot(&t)?;
    keep(&t, "before-restore", &now)?;
    let changes = project::git(
        &t.path,
        &["diff", "--name-status", "-z", "--no-renames", &commit, &now],
    )?;
    let parts: Vec<_> = changes.split_terminator('\0').collect();
    let mut rewrite = vec![];
    // Remove new files first: one may sit where a folder or file has to return.
    for pair in parts.chunks_exact(2) {
        if pair[0] == "A" {
            let path = t.path.join(pair[1]);
            fs::remove_file(&path)?;
            let mut dir = path.parent();
            while let Some(d) = dir.filter(|d| *d != t.path && fs::remove_dir(d).is_ok()) {
                dir = d.parent();
            }
        } else {
            rewrite.push(pair[1]);
        }
    }
    let source = format!("--source={commit}");
    for batch in rewrite.chunks(200) {
        let mut args = vec![
            "--literal-pathspecs",
            "restore",
            &source,
            "--worktree",
            "--",
        ];
        args.extend(batch);
        project::git(&t.path, &args)?;
    }
    let changed = project::changed(&t);
    let task = x.edit(id)?;
    task.status = if changed { "review" } else { "ready" }.into();
    task.restored = true;
    x.baselines.insert(id.into(), now);
    x.msg(
        id,
        json!({"kind":"notice","text":"Files restored to before that message. The conversation is unchanged."}),
    )?;
    x.save()?;
    drop(x);
    let shown = artifacts::publish(h, id);
    h.lock().unwrap().baselines.remove(id);
    shown
}
