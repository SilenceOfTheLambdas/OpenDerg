@tool
extends EditorPlugin

var server := TCPServer.new()
var clients := {}
var token := OS.get_environment("OPENDERG_TOKEN")
var timestamps := {}
var debugger_plugin := GameMonitor.new()

class GameMonitor extends EditorDebuggerPlugin:
	var running := false
	var paused := false
	var serial := 0
	var replies := {}

	func _has_capture(prefix: String) -> bool:
		return prefix == "openderg"

	func _capture(message: String, data: Array, _session_id: int) -> bool:
		if message != "openderg:snapshot" or data.size() != 2:
			return false
		if replies.has(data[0]):
			replies[data[0]] = data[1]
		return true

	func inspect(path: String) -> Dictionary:
		for session in get_sessions():
			if not session.is_active():
				continue
			if session.is_breaked():
				return {"error":"Paused at a breakpoint. Resume the game to refresh."}
			serial += 1
			var key := str(serial)
			replies[key] = null
			session.send_message("openderg:inspect",[key,path])
			var end := Time.get_ticks_msec() + 2500
			while replies[key] == null and Time.get_ticks_msec() < end and session.is_active():
				await Engine.get_main_loop().process_frame
			var snapshot = replies[key]
			replies.erase(key)
			if snapshot != null:
				return {"result":snapshot}
			return {"error":"Waiting for the game debugger. Try refreshing."}
		return {"error":"Play a scene to inspect the running game."}

	func _setup_session(id: int) -> void:
		var session := get_session(id)
		session.started.connect(func(): running = true)
		session.stopped.connect(func(): running = false; paused = false)
		session.breaked.connect(func(_can_debug): paused = true)
		session.continued.connect(func(): paused = false)

func _enter_tree() -> void:
	if token.is_empty():
		return
	add_debugger_plugin(debugger_plugin)
	scene_changed.connect(_remember)
	if server.listen(int(OS.get_environment("OPENDERG_PORT")), "127.0.0.1") != OK:
		push_error("OpenDerg failed to bind editor bridge")
	# The private display is small. Godot restores its layout after plugins
	# load, so wait before hiding the panels.
	get_tree().create_timer(1.5).timeout.connect(_hide_panels)

# Docks come back with Godot's distraction-free button, the bottom panel from
# its tabs.
func _hide_panels() -> void:
	EditorInterface.distraction_free_mode = true
	hide_bottom_panel()

func _exit_tree() -> void:
	server.stop()
	clients.clear()
	if not token.is_empty():
		remove_debugger_plugin(debugger_plugin)

func _remember(node: Node) -> void:
	if node and node.scene_file_path:
		timestamps[node.scene_file_path] = FileAccess.get_md5(node.scene_file_path)

func _process(_delta: float) -> void:
	if not server.is_listening():
		return
	if server.is_connection_available():
		clients[server.take_connection()] = [PackedByteArray(), Time.get_ticks_msec()]
	for peer: StreamPeerTCP in clients.keys():
		peer.poll()
		if peer.get_status() != StreamPeerTCP.STATUS_CONNECTED or Time.get_ticks_msec() - clients[peer][1] > 5000:
			clients.erase(peer)
			continue
		var size := peer.get_available_bytes()
		if size <= 0:
			continue
		clients[peer][0].append_array(peer.get_data(size)[1])
		if not 10 in clients[peer][0]:
			continue
		var request = JSON.parse_string(clients[peer][0].get_string_from_utf8())
		clients.erase(peer)
		if request is Dictionary and request.get("token") == token:
			_reply(peer, request.args)

func _reply(peer: StreamPeerTCP, args: Dictionary) -> void:
	var response: Dictionary
	if args.action == "inspect_runtime":
		response = await debugger_plugin.inspect(str(args.get("path",".")))
	else:
		response = _handle(args)
	peer.put_data((JSON.stringify(response) + "\n").to_utf8_buffer())

func _tree(node: Node) -> Dictionary:
	var children := []
	for child in node.get_children():
		children.append(_tree(child))
	return {"name": node.name, "type": node.get_class(), "children": children}

func _handle(a: Dictionary) -> Dictionary:
	var root := EditorInterface.get_edited_scene_root()
	match a.action:
		"state":
			return {"result":{"running":debugger_plugin.running,"paused":debugger_plugin.paused,"unsaved":EditorInterface.get_unsaved_scenes()}}
		"stop":
			EditorInterface.stop_playing_scene()
			return {"result":"Stopped"}
		"play":
			if EditorInterface.get_unsaved_scenes().size():
				return {"error":"Save changes before playing"}
			if a.get("focus",false):
				_hide_panels()
			if a.get("current",false):
				EditorInterface.play_current_scene()
			else:
				EditorInterface.play_main_scene()
			return {"result":"Play requested"}
		"open_scene":
			if not a.file.begins_with("res://") or ".." in a.file or not a.file.ends_with(".tscn"):
				return {"error":"Expected a res:// scene"}
			EditorInterface.open_scene_from_path(a.file)
			return {"result":"Opening scene"}
	if not root:
		return {"error":"Open a scene first"}
	var file := root.scene_file_path
	var path := str(a.get("path","."))
	if path.begins_with("/") or ".." in path or ":" in path:
		return {"error":"Use a relative node path"}
	var node := root.get_node_or_null(path)
	if not node:
		return {"error":"Node not found"}
	match a.action:
		"get_scene_tree":
			return {"result":_tree(root)}
		"inspect_node":
			var props := {}
			for p in node.get_property_list():
				if p.usage & PROPERTY_USAGE_STORAGE:
					props[p.name] = str(node.get(p.name)).left(1000)
			return {"result":props}
	if file.is_empty() or (timestamps.has(file) and FileAccess.get_md5(file) != timestamps[file]):
		return {"error":"Save or reload the scene manually before editing"}
	var undo := get_undo_redo()
	match a.action:
		"save_scene":
			if EditorInterface.save_scene() != OK:
				return {"error":"Unable to save"}
			_remember(root)
			return {"result":"Saved"}
		"set_property","rename_node","attach_script":
			var key := str(a.get("property","name"))
			var val = a.get("value",a.get("name"))
			if a.action == "attach_script":
				if not a.file.begins_with("res://") or ".." in a.file or not a.file.ends_with(".gd"):
					return {"error":"Expected a project script"}
				key = "script"
				val = load(a.file)
				if not val is Script:
					return {"error":"Invalid script"}
			elif not key in node or key in ["owner","script","scene_file_path"]:
				return {"error":"Invalid property"}
			if val is Array and val.size() == 2:
				val = Vector2(val[0],val[1])
			elif val is Array and val.size() == 3:
				val = Vector3(val[0],val[1],val[2])
			undo.create_action("OpenDerg edit",UndoRedo.MERGE_DISABLE,root)
			undo.add_do_property(node,key,val)
			undo.add_undo_property(node,key,node.get(key))
		"create_node":
			if not ClassDB.is_parent_class(a["class"],"Node") or not ClassDB.can_instantiate(a["class"]):
				return {"error":"Invalid node class"}
			var child: Node = ClassDB.instantiate(a["class"])
			child.name = a.name
			undo.create_action("OpenDerg add",UndoRedo.MERGE_DISABLE,root)
			undo.add_do_method(node,"add_child",child,true)
			undo.add_do_method(child,"set_owner",root)
			undo.add_do_reference(child)
			undo.add_undo_method(node,"remove_child",child)
		"remove_node","move_node":
			if node == root or node.owner != root:
				return {"error":"Choose an owned child"}
			var parent := node.get_parent()
			if a.action == "move_node":
				if ".." in a.parent or a.parent.begins_with("/"):
					return {"error":"Invalid parent"}
				var target := root.get_node_or_null(a.parent)
				if not target or node == target or node.is_ancestor_of(target):
					return {"error":"Invalid parent"}
				undo.create_action("OpenDerg move",UndoRedo.MERGE_DISABLE,root)
				undo.add_do_method(node,"reparent",target)
				undo.add_undo_method(node,"reparent",parent)
			else:
				undo.create_action("OpenDerg remove",UndoRedo.MERGE_DISABLE,root)
				undo.add_do_method(parent,"remove_child",node)
				undo.add_undo_reference(node)
				undo.add_undo_method(parent,"add_child",node)
				undo.add_undo_method(node,"set_owner",root)
				for sub in node.find_children("*","",true,false):
					if sub.owner == root:
						undo.add_undo_method(sub,"set_owner",root)
			undo.add_undo_method(parent,"move_child",node,node.get_index())
		_:
			return {"error":"Unknown action"}
	undo.commit_action()
	return {"result":"Updated"}
