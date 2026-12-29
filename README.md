# OpenDerg

OpenDerg is a local Linux desktop studio for working on Godot games with Claude Code and Codex. Each task has a Git worktree, conversation, and optional private editor display. Tasks share a project canvas.

![Example workspace with an art direction question](docs/workspace.png)

## Start here

Run `./OpenDerg` from a checkout with the release build. The launcher uses the AppImage under `src-tauri/target/release/bundle/appimage`. It also discovers the project-local Fedora dependencies in `.local/usr` when present. On systems without FUSE it extracts the AppImage at startup. You can instead install the RPM under `src-tauri/target/release/bundle/rpm` with a system package manager.

Choose **Emberfall** to try the sample conversation, canvas, questions and approvals without sending anything to a model. The example resets when closed. The standalone browser development server only provides the example.

### Runtime requirements

Use a recent Godot 4 editor with X11 support. Godot 4.7.1 was used for integration testing. Install the standard CLI for each desired agent and sign in there first. OpenDerg invokes `claude` or `codex` on PATH, using each tool's own configuration and account. The provider may charge for agent use.

On Fedora the runtime packages for the installed application and Live view are available with

```sh
sudo dnf install git gtk3 webkit2gtk4.1 godot tigervnc-x11-server openbox xorg-x11-xauth xdotool ImageMagick libnotify
```

Check **Settings → Environment** for missing executables. Set an absolute path to a different Godot binary if needed. Reopen Settings to refresh the checks. The Live display runs X11 privately even on a Wayland desktop.

### First project

1. Create an empty, 2D or 3D project in a new folder, or open a folder containing `project.godot`. OpenDerg expects the Git root to be the project folder. For an existing non-Git project, inspect ignored files before choosing to initialize and commit the baseline.
2. Create a named task and select the agent. Leave the model blank to use its default. A task starts from the current branch's committed HEAD. Changes in the original checkout stay there.

   The bar under the message box sets the model, mode and thinking effort for the next message. **Manual** asks before changing files, **Plan** reads and proposes without changing them, and **Auto** edits on its own while the provider checks risky actions. The bar also shows how much of your 5-hour and weekly usage is left, as reported by each CLI. It refreshes after each turn and every five minutes.
3. Describe the goal. For example, ask the agent to inspect the scene and use `ask_user` to ask about movement style before making edits. Watch the task rail for **Needs input** or **Needs approval**. Answers require explicit submission. Granting permission is a separate action.
4. In **Canvas**, drag or paste images, draw, add notes, double-click to edit text and Shift-click to select multiple objects. Use the layers button in chat to attach your selection. The folder button copies a selected image to the game worktree. PNG export saves the selection or whole board.

   Files an agent creates or changes are added to the canvas after each turn and before it asks you something. Double-click a card to open it. HTML pages run as sandboxed previews with no network or app access, and scenes can be opened in Godot. Git-ignored files and files outside the task worktree are not shown.
5. In **Live**, launch Godot, or let the agent's first editor tool start it. Use **Take control** to interrupt an active turn and operate the display yourself. Save your edits. **Resume agent** sends a new turn with a screenshot when there is an existing provider session. Closing the display terminates the editor and game. Save before closing either the display or OpenDerg.
6. Open **Changes** and refresh the review. Select a scene to compare nodes and properties, or a raster asset to see the original and proposed images. These views use the same Git snapshot as the diff. Close Live and stop active jobs before merging. The merge creates a single snapshot commit from the task's original base and applies it to the original branch. The base checkout must be clean. A changed snapshot requires a fresh review. If Git reports a conflict, the app attempts to abort the merge and retains the worktree for resolution.
7. Archive completed tasks to hide them. Discard removes the worktree and its task branch after a name confirmation. Save anything worth keeping first.

![A real Godot editor inside the Live panel](docs/live.png)

### While you work

- **Queue a message.** Send while the agent is busy and it goes after the current turn. Queued messages wait if the turn fails or you take control. Stop returns them to the message box.
- **Fix an error.** In **Console → Errors**, **Fix this** puts that error in the message box.
- **Screenshot to canvas.** In **Live**, the button beside the camera adds a screenshot to the board so you can draw on it.
- **Restore files.** Each message sent from now on has **Restore files to before this**. It rolls back the task's files, not the conversation. Close Live first. Git-ignored files are left alone.
- **Report a problem.** In **Live**, press **F8** or **Report**. A screenshot, the game's frame rate and recent errors go into the message box for you to describe what happened.
- **Tidy up.** Rename a task from its details. Remove a project from the home list with its ×. On the canvas, drag a box to select, use the tool keys shown in each tooltip, and bring back items an agent removed.

### Playing what the agent made

After the agent replies, **Play game** appears under the conversation. It opens Live, launches the main scene to fill the editor and gives you the controls. The editor starts with its docks and bottom panel hidden, at 60 FPS; Godot’s distraction-free button (top right of the main view) brings the docks back, and the tabs along the bottom reopen that panel. **Done playing** (in the chat or in Live) stops the game and hands control back without sending anything. If you want the agent to carry on from what you did, use **Done, continue agent** in Live, which sends it a screenshot. To describe a problem, use **Report** (F8).

### What the agent is doing

Each step is titled by what it does, such as **Run the test suite**, **Notion · Create pages** or **Edit player.gd +12 −3**. Finished steps between the agent's messages fold into one line with a count; open it to see each one. Running and failed steps stay in view. Conversations recorded earlier keep their old titles, apart from tidier service names.

### Skill suggestions

Type **/** in the message box to list the commands and skills the task's agent offers, including the project's own. Type to filter, move with the arrow keys and press **Enter** or **Tab** to pick one. **Escape** closes the list. Codex skills are inserted as `$name`, which is how Codex recognises them.

### Playable builds

On the canvas, **Build game** (box button) exports the task's current files for Linux or Windows and adds a card. Open the card to play a Linux build, show its folder, or delete it. Deleting the card alone leaves the files on disk.

Godot needs export templates for its exact version. Install them in Godot under **Editor → Manage Export Templates**, and set that Godot in **Settings** if it is not the one on your `PATH`. The project needs a main scene. Its own export preset is used if it has one. Git-ignored files are not included.

### Design brief, variations and previews

- **Design brief** (book button above the task list): notes such as genre, art style and controls. Each task's agent gets them with its next message, and again after you edit them.
- **Variations** (fork button): one request becomes up to three Claude Code and three Codex tasks. Each uses your plan limits. Their canvas frames sit side by side.
- **Previews.** Sound files made by an agent play on the canvas. For a sprite sheet, open the image and choose **Animate frames**, then set columns, rows and speed.

### Inspect a playtest

The inspector is open beside **Live** by default; close it with its × or the **Scene tree** button, and it stays closed. The **Editor** tab shows the scene being edited. Press **Play** and choose **Running game** to see nodes created by scripts, inspect script variables and check game FPS and recent warnings. Select a node and filter by property name or value. Use the chat button to add context to the current draft. Review it before sending.

While the running game tab is open, auto-refresh requests a snapshot about every 1.2 seconds. Turn it off to read a snapshot at your own pace. The agent can request the same data with `inspect_runtime` and a scene-relative node path such as `Player/Camera2D` or `.` for the root.

![Running game inspector in a private Godot desktop](docs/runtime.png)

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| Ctrl K | Find a task, view or command |
| Ctrl J | Cycle unanswered questions and approvals, including multiple requests in one task |
| Enter / Shift Enter | Send a message / insert a newline |
| 1–9 | Choose an option while the question card has focus |
| Ctrl Enter | Continue or submit a focused question |
| Ctrl Z / Ctrl Shift Z | Undo / redo on the canvas |
| Escape | Leave panel focus or clear a selection |

## Data and trust

OpenDerg keeps SQLite state, imported assets and worktrees under the Tauri app data directory, normally `~/.local/share/studio.openderg.app`. Layout, canvas camera positions and drafts use WebKit local storage. Chat content, approvals, file previews and images may contain sensitive material. Local storage is unencrypted. Archive and discard are not secure data erasure. Files attached to a prompt or requested by an agent can be sent to its provider.

Use only trusted projects. Worktrees separate changes but share Git metadata. Agents, shell commands, the Godot editor and project scripts run as your user. Provider permissions still apply. The terminal runs individual shell commands in the worktree. It does not keep an interactive shell alive.

The managed editor plugin lives in `addons/openderg_bridge` while Live runs. A temporary autoload uses Godot's debugger connection to inspect the running game. The review excludes the managed directory and Godot import cache, and strips the plugin and autoload entries from the proposed commit. The display uses an Xauthority cookie, a private RFB Unix socket, and a loopback WebSocket with a random task URL. The editor plugin checks a session secret. The agent MCP bridge runs over stdio and a temporary task-specific Unix socket.

Restarting restores project state, drafts and transcripts. Turns that lost their processes are paused and orphaned prompts expire. Send a new message to resume a saved provider session. A running editor and unsaved scene state cannot survive a process crash.

## Build and test

Install recent Node.js, npm, stable Rust, Python 3 for the test fixtures, and the following Fedora development dependencies in addition to the runtime requirements.

```sh
sudo dnf install gcc gcc-c++ make pkgconf-pkg-config webkit2gtk4.1-devel gtk3-devel libsoup3-devel libayatana-appindicator-gtk3-devel librsvg2-devel rpm-build
npm ci
npm run tauri dev
```

Run the following from the repository root. Playwright starts its own local Vite server on port 5173, so stop the development server first.

```sh
npm run build
npx playwright install chromium
npm test
OPENDERG_PROFILE=1 npx playwright test performance
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml real_live -- --ignored
python3 tests/cli_smoke.py
npm run package:linux
```

The ignored test launches two real editors and temporary private X servers, runs a scene and checks a script-created node, its properties and a runtime warning. The other Rust tests use mock providers, temporary repositories and local sockets. The CLI smoke test requires both agent executables on PATH and runs them with disposable homes, dummy keys and scripted loopback responses.

The Playwright tests exercise the example UI, including a 10,000-message virtualized transcript. The optional performance test measures zoom animation frames and the time to two animation frames after cached task switches and simulated input during streaming. These Chromium measurements exclude the native shell and VNC transport. Packaging uses WebKit helpers under `/usr` by default. Set `WEBKIT_PREFIX` if staging Fedora packages elsewhere.

For this workspace's local toolchain, source `.local/env` from the repository root before running Cargo. The project-local Chromium cache is `.local/browser`. The project launcher above is the simplest way to run the built application on this machine.

## Current limitations

- Linux x86-64 only. Hardware acceleration, actual frame rates, memory targets and startup latency depend on the local runtime and have not been certified.
- The adapters use provider-specific streaming protocols. Native login and billable model turns require separate real-account validation. The tests cover initialization and simulated agent interactions.
- Game inspection is read-only and requires a responsive debugging session. It samples the current scene up to 1,000 nodes, 250 properties per selected node and the last 32 diagnostics on Godot versions with Logger support. Collections are summarized. The editor plugin supports common scalar and vector edits.
- Scene summaries compare simple node and property lines by path. Check the full diff for multiline values, subresources and connections. Git conflicts require manual resolution. Text previews are limited to 2 MB, raster imports to 24 MB.
- This is a development release. Keep project backups and review changes before merging.
