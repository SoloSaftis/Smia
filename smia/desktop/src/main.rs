//! Smia's desktop window. It shows the page the board server serves at /app, so the desktop app and
//! the browser always have the same dashboard. If no server runs yet, it starts one and stops it again.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{env, io::{Read, Write}, net::{SocketAddr, TcpStream}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{Arc, atomic::Ordering}, time::{Duration, Instant}};
use tao::{dpi::LogicalSize, event::{Event, StartCause, WindowEvent}, event_loop::{ControlFlow, EventLoopBuilder}, window::{Icon, ResizeDirection, WindowBuilder}};
use tray_icon::{TrayIconBuilder, menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem}};
use wry::{NewWindowResponse, WebViewBuilder};

/// Is Smia served on this port? This only tells pages apart; whether the server is really ours is checked by
/// `verify_backend` before any page is loaded, and again by `our_server` before the microphone is given.
fn ready(port: u16) -> bool {
    let ask = || -> std::io::Result<bool> {
        let mut s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(400))?;
        s.set_read_timeout(Some(Duration::from_secs(2)))?;
        write!(s, "GET /app HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")?;
        let mut text = Vec::new();
        s.take(65536).read_to_end(&mut text)?;
        let text = String::from_utf8_lossy(&text);
        Ok(text.starts_with("HTTP/1.1 200") && text.contains("<title>Smia</title>"))
    };
    ask().unwrap_or(false)
}

/// The sockets listening on this port, from the text of /proc/net/tcp or tcp6: their inode numbers.
#[cfg(any(target_os = "linux", test))]
fn listening(table: &str, port: u16) -> Vec<u64> {
    table.lines().skip(1).filter_map(|line| {
        let f: Vec<&str> = line.split_whitespace().collect();
        let local_port = u16::from_str_radix(f.get(1)?.rsplit_once(':')?.1, 16).ok()?;
        (local_port == port && *f.get(3)? == "0A").then(|| f.get(9)?.parse().ok()).flatten()
    }).collect()
}

/// Does this command line run `server/server.mjs` from this board, as Node's script? The script must be the first
/// argument (as the desktop and the board's own service start it); relative paths count from the process's folder.
#[cfg(any(target_os = "linux", test))]
fn runs_board_server(cmdline: &[u8], cwd: &Path, board: &Path) -> bool {
    let Ok(want) = board.join("server/server.mjs").canonicalize() else { return false };
    cmdline.split(|&b| b == 0).nth(1).and_then(|a| std::str::from_utf8(a).ok())
        .is_some_and(|a| cwd.join(a).canonicalize().is_ok_and(|p| p == want))
}

/// Is this program Node itself? Its name must be exactly node or nodejs: "nodemon" or "node-anything" are other programs.
#[cfg(any(target_os = "linux", test))]
fn is_node(exe: &Path) -> bool { exe.file_name().is_some_and(|n| n == "node" || n == "nodejs") }

/// The processes listening on this port that this user can see. None when nothing listens.
#[cfg(target_os = "linux")]
fn listeners(port: u16) -> Option<std::collections::HashSet<u32>> {
    let mut inodes = Vec::new();
    for table in ["/proc/net/tcp", "/proc/net/tcp6"] { inodes.extend(listening(&std::fs::read_to_string(table).unwrap_or_default(), port)); }
    if inodes.is_empty() { return None; }
    let mut owners = std::collections::HashSet::new();
    for entry in std::fs::read_dir("/proc").into_iter().flatten().flatten() {
        let Some(pid) = entry.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) else { continue };
        for fd in std::fs::read_dir(entry.path().join("fd")).into_iter().flatten().flatten() {
            let Ok(to) = std::fs::read_link(fd.path()) else { continue };
            let to = to.to_string_lossy();
            if inodes.iter().any(|i| to == format!("socket:[{i}]")) { owners.insert(pid); }
        }
    }
    Some(owners)
}

/// Is the program answering on this port really our board server? It must be the Node that Smia started, or this user's
/// own Node running this board's server/server.mjs as its script. A page title proves nothing: any program can send one.
#[cfg(target_os = "linux")]
fn our_server(port: u16, child: Option<u32>, board: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Some(owners) = listeners(port) else { return false };
    let me = std::fs::metadata("/proc/self").map(|m| m.uid()).ok();
    // Every listener must be ours; one we cannot see (another user's) leaves owners short.
    !owners.is_empty() && owners.iter().all(|&pid| {
        if Some(pid) == child { return true; }
        let at = PathBuf::from(format!("/proc/{pid}"));
        std::fs::metadata(&at).is_ok_and(|m| Some(m.uid()) == me)
            && std::fs::read_link(at.join("exe")).is_ok_and(|e| is_node(&e))
            && match (std::fs::read(at.join("cmdline")), std::fs::read_link(at.join("cwd"))) { (Ok(c), Ok(cwd)) => runs_board_server(&c, &cwd, board), _ => false }
    })
}

/// Before any page is loaded into the window (whose storage holds private drafts): is the board server on this port ours,
/// and did this window start it? Ok(true) only when the child this window started is the one listening; another
/// verified board server (the owner's own, or one that won the start) is shared. Anything else gets the problem page.
#[cfg(target_os = "linux")]
fn verify_backend(port: u16, child: Option<u32>, board: &Path) -> Result<bool, String> {
    if !our_server(port, child, board) {
        return Err(format!("Another program answers on port {port}, not this board's server, so Smia does not show it. Stop that program, or give the board another port in projects.json."));
    }
    Ok(child.is_some_and(|c| listeners(port).is_some_and(|l| l.contains(&c))))
}
#[cfg(not(target_os = "linux"))]
fn verify_backend(_: u16, child: Option<u32>, _: &Path) -> Result<bool, String> { Ok(child.is_some()) } // no process check here yet

/// Asks the owner once while this window is open before the microphone is used.
#[cfg(target_os = "linux")]
fn allow_microphone(parent: Option<&gtk::Window>) -> bool {
    use gtk::prelude::*;
    let dialog = gtk::MessageDialog::new(parent, gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT, gtk::MessageType::Question, gtk::ButtonsType::None, "Let Smia use the microphone?");
    dialog.set_secondary_text(Some("Smia listens only while you talk to your assistant. It asks again the next time you open Smia."));
    dialog.add_button("Don't allow", gtk::ResponseType::No);
    dialog.add_button("Allow", gtk::ResponseType::Yes);
    dialog.set_default_response(gtk::ResponseType::No);
    let yes = dialog.run() == gtk::ResponseType::Yes;
    unsafe { dialog.destroy(); }
    yes
}

/// Where Smia keeps how its window was left: its normal width and height in logical pixels, with "max" before them
/// when it was maximized, so un-maximizing later goes back to the size the owner chose.
fn window_file() -> PathBuf {
    let config = env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|p| p.is_absolute())
        .unwrap_or_else(|| env::var_os("HOME").or_else(|| env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default().join(".config"));
    config.join("smia").join("window")
}

/// The first start has no file and opens maximized, so the walk-through has room. Later starts open as the window was left.
fn window_was() -> Option<(bool, Option<(f64, f64)>)> {
    let text = std::fs::read_to_string(window_file()).ok()?;
    let text = text.trim();
    let (max, size) = match text.strip_prefix("max") { Some(rest) => (true, rest.trim()), None => (false, text) };
    let size = size.split_once('x').and_then(|(w, h)| Some((w.parse::<f64>().ok()?, h.parse::<f64>().ok()?)))
        .filter(|&(w, h)| w >= 620.0 && h >= 460.0 && w <= 10000.0 && h <= 10000.0);
    (max || size.is_some()).then_some((max, size))
}

fn remember_window(window: &tao::window::Window, normal: Option<LogicalSize<f64>>) {
    let now = window.inner_size().to_logical::<f64>(window.scale_factor());
    let size = if window.is_maximized() { normal } else { Some(now) };
    let size = size.map(|s| format!("{:.0}x{:.0}", s.width, s.height)).unwrap_or_default();
    let text = if window.is_maximized() { format!("max {size}").trim().to_string() } else { size };
    let file = window_file();
    if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
    let _ = std::fs::write(file, text);
}

/// ToDoBoard's folder: SMIA_BOARD, the one this program was built in, or ~/Dev/ToDoBoard.
fn board() -> PathBuf {
    if let Some(p) = env::var_os("SMIA_BOARD") { return p.into(); }
    let here = env::current_exe().ok().and_then(|p| p.canonicalize().ok()).unwrap_or_default();
    // Windows writes the real path as \\\\?\\C:\\..., which Node does not take.
    let here = here.to_str().and_then(|t| t.strip_prefix(r"\\?\")).map(PathBuf::from).unwrap_or(here);
    if let Some(p) = here.ancestors().find(|p| p.join("server/server.mjs").is_file()) { return p.into(); }
    env::var_os("HOME").or_else(|| env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default().join("Dev/ToDoBoard")
}

/// The port in its projects.json ("port": 47615), which is also the usual one.
fn port_of(board: &Path) -> u16 {
    let file = env::var_os("TODO_REGISTRY").map(PathBuf::from).unwrap_or_else(|| board.join("projects.json"));
    let text = std::fs::read_to_string(file).unwrap_or_default();
    text.split_once("\"port\"").map(|(_, rest)| rest.trim_start_matches([' ', ':', '\t', '\r', '\n']).chars().take_while(char::is_ascii_digit).collect::<String>()).and_then(|n| n.parse().ok()).unwrap_or(47615)
}

fn start(board: &Path, port: u16) -> Result<Child, String> {
    let server = board.join("server/server.mjs");
    if !server.is_file() { return Err(format!("ToDoBoard was not found in {}. Set SMIA_BOARD to its folder.", board.display())); }
    let mut node = Command::new("node");
    node.arg(&server).arg("--with-parent").current_dir(board).stdin(Stdio::piped()).env("TODO_PORT", port.to_string());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; node.creation_flags(0x0800_0000); } // no console window
    let mut child = node.spawn().map_err(|e| format!("Node could not start: {e}"))?;
    let until = Instant::now() + Duration::from_secs(10);
    while Instant::now() < until {
        if ready(port) { return Ok(child); }
        if let Ok(Some(status)) = child.try_wait() { return Err(format!("The board server stopped at once ({status}). Perhaps an older ToDoBoard is running on port {port}.")); }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("The board server did not answer within 10 seconds.".into())
}

/// The board server this window looks after: the child it started, if it did, and whether that child is really the one listening.
#[derive(Default)]
struct Backend { child: std::sync::Mutex<Option<Child>>, id: std::sync::atomic::AtomicU32, owns: std::sync::atomic::AtomicBool, busy: std::sync::atomic::AtomicBool }

impl Backend {
    fn take_over(&self, child: Option<Child>, owns: bool) {
        self.id.store(child.as_ref().map_or(0, Child::id), Ordering::SeqCst);
        self.owns.store(owns, Ordering::SeqCst);
        if let Ok(mut c) = self.child.lock() { *c = child; }
    }
    fn child_id(&self) -> Option<u32> { Some(self.id.load(Ordering::SeqCst)).filter(|&i| i != 0) }
    fn owns(&self) -> bool { self.owns.load(Ordering::SeqCst) }

    /// Smia is opened again: when its server has died, a new one is started and checked like the first. One that still
    /// runs is left alone, also when it is only slow, and so is another one that answers. The page finds it by itself.
    fn revive(&self, board: &Path, port: u16) {
        if self.busy.swap(true, Ordering::SeqCst) { return; }
        let alive = self.child.lock().is_ok_and(|mut c| c.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))));
        let answers = || TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(400)).is_ok();
        if !alive && !answers() && let Ok(mut child) = start(board, port) {
            match verify_backend(port, Some(child.id()), board) {
                Ok(owns) => self.take_over(Some(child), owns),
                Err(_) => { let _ = child.kill(); let _ = child.wait(); }
            }
        }
        self.busy.store(false, Ordering::SeqCst);
    }

    /// The server ends with our side of its input, after saving chats and closing tools; then make sure.
    fn stop(&self) {
        let Some(mut child) = self.child.lock().ok().and_then(|mut c| c.take()) else { return };
        drop(child.stdin.take());
        for _ in 0..60 { if matches!(child.try_wait(), Ok(Some(_))) { return; } std::thread::sleep(Duration::from_millis(100)); }
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Only plain web links, and only through the system's own browser.
fn open_outside(url: &str) {
    if !(url.starts_with("https://") || url.starts_with("http://")) { return; }
    #[cfg(target_os = "linux")]
    let program = "xdg-open";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    if let Ok(mut child) = Command::new(program).arg(url).spawn() { std::thread::spawn(move || child.wait()); }
}

/// Smia's anvil, as raw pixels made from smia/web/icon.svg (icons/ holds the PNGs they come from).
const ICON_256: &[u8] = include_bytes!("../icons/smia-256.rgba");
const ICON_64: &[u8] = include_bytes!("../icons/smia-64.rgba");

/// What the exit question says: the board and the assistant's jobs stop only when this window started the server.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))] // only Linux asks before exiting
fn exit_text(owns_server: bool) -> &'static str {
    if owns_server { "Your assistant and its jobs stop until you open Smia again." }
    else { "Only this window closes. The board was already running before Smia opened, so your assistant and its jobs keep running." }
}

/// Asks before Smia really ends, saying what stops with it.
#[cfg(target_os = "linux")]
fn sure_to_exit(window: &tao::window::Window, owns_server: bool) -> bool {
    use gtk::prelude::*;
    use tao::platform::unix::WindowExtUnix;
    let dialog = gtk::MessageDialog::new(Some(window.gtk_window()), gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT, gtk::MessageType::Question, gtk::ButtonsType::None, "Exit Smia?");
    dialog.set_secondary_text(Some(exit_text(owns_server)));
    dialog.add_button("Keep running", gtk::ResponseType::No);
    dialog.add_button("Exit", gtk::ResponseType::Yes);
    dialog.set_default_response(gtk::ResponseType::No);
    let yes = dialog.run() == gtk::ResponseType::Yes;
    unsafe { dialog.destroy(); }
    yes
}
#[cfg(not(target_os = "linux"))]
fn sure_to_exit(_: &tao::window::Window, _: bool) -> bool { true }

/// Whether the desktop shows tray icons at all. Without a host (GNOME without its extension) the icon is made but never
/// seen, and a hidden Smia could not be found again: then closing asks to exit instead.
#[cfg(target_os = "linux")]
fn tray_host() -> bool {
    use gtk::gio;
    let Ok(bus) = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) else { return false };
    bus.call_sync(Some("org.freedesktop.DBus"), "/org/freedesktop/DBus", "org.freedesktop.DBus", "NameHasOwner",
        Some(&("org.kde.StatusNotifierWatcher",).into()), None, gio::DBusCallFlags::NONE, 2000, gio::Cancellable::NONE)
        .ok().and_then(|v| v.get::<(bool,)>()).is_some_and(|(owned,)| owned)
}
#[cfg(not(target_os = "linux"))]
fn tray_host() -> bool { true }

/// One Smia at a time: a second start shows the first window (also when it waits in the tray) and ends.
/// Called before anything looks for or starts the board server, so two quick starts never both start one.
#[cfg(unix)]
fn only_one(port: u16, show: impl Fn() + Send + 'static) -> bool {
    let dir = env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(env::temp_dir);
    claim(&dir, port, show)
}

/// The lock file decides who is first; only its holder touches the socket, so no socket another Smia just made is removed.
#[cfg(unix)]
fn claim(dir: &Path, port: u16, show: impl Fn() + Send + 'static) -> bool {
    use std::io::{Read, Write};
    use std::os::unix::net::{UnixListener, UnixStream};
    let name = format!("smia-{port}"); // one Smia per board: the preview and the everyday one do not mix
    let socket = dir.join(format!("{name}.sock"));
    let tell = || -> bool { UnixStream::connect(&socket).and_then(|mut other| other.write_all(b"show")).is_ok() };
    let Ok(lock) = std::fs::OpenOptions::new().create(true).truncate(false).write(true).open(dir.join(format!("{name}.lock"))) else { return true };
    match lock.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => {
            // The first Smia may still be starting: give it a moment to open its socket.
            for _ in 0..50 { if tell() { break; } std::thread::sleep(Duration::from_millis(100)); }
            return false;
        }
        Err(std::fs::TryLockError::Error(_)) => return true, // a folder without locks: carry on alone
    }
    if tell() { return false; } // an older Smia without the lock file still runs
    let _ = std::fs::remove_file(&socket); // left by a Smia that did not end cleanly; we hold the lock, so it is no one's now
    let Ok(listener) = UnixListener::bind(&socket) else { return true };
    std::thread::spawn(move || {
        let _lock = lock; // held as long as Smia runs
        for mut call in listener.incoming().flatten() {
            let mut said = [0u8; 4];
            if call.read_exact(&mut said).is_ok() && &said == b"show" { show(); }
        }
    });
    true
}
#[cfg(not(unix))]
fn only_one(_: u16, _: impl Fn() + Send + 'static) -> bool { true }

fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Choosing files opens the desktop's own window (Dolphin's on KDE) instead of GTK's.
    #[cfg(target_os = "linux")]
    if env::var_os("GTK_USE_PORTAL").is_none() { unsafe { env::set_var("GTK_USE_PORTAL", "1"); } } // nothing else runs yet
    let board = board();
    let port: u16 = env::var("SMIA_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or_else(|| port_of(&board));

    // The desktop matches the window to smia.desktop by this name, and shows its icon in the taskbar.
    #[cfg(target_os = "linux")]
    { gtk::glib::set_prgname(Some("smia")); gtk::glib::set_application_name("Smia"); }
    let events = EventLoopBuilder::<String>::with_user_event().build();
    let proxy = events.create_proxy();
    let again = std::sync::Mutex::new(events.create_proxy());
    if !only_one(port, move || { if let Ok(p) = again.lock() { let _ = p.send_event("tray:open".into()); } }) {
        return Ok(());
    }
    // Only the one Smia that holds the lock looks for the server and starts it when none answers.
    let (server, mut problem) = if ready(port) { (None, None) } else { match start(&board, port) { Ok(c) => (Some(c), None), Err(e) => (None, Some(e)) } };
    // Verified before the window loads anything from that port; only a server this window started and that really listens is ours to stop.
    let mut owns_server = false;
    if problem.is_none() { match verify_backend(port, server.as_ref().map(Child::id), &board) { Ok(own) => owns_server = own, Err(e) => problem = Some(e) } }
    let backend = Arc::new(Backend::default());
    backend.take_over(server, owns_server);
    let was = window_was();
    let (maximized, size) = match was { None => (true, None), Some((max, size)) => (max, size) };
    // A size from a larger screen is made to fit this one, and the window is centred on it.
    let screen = events.primary_monitor().map(|m| m.size().to_logical::<f64>(m.scale_factor()));
    let fit = |(w, h): (f64, f64)| match screen { Some(s) => ((w.min(s.width * 0.95)).max(620.0), (h.min(s.height * 0.92)).max(460.0)), None => (w, h) };
    let (w, h) = fit(size.unwrap_or((1440.0, 900.0)));
    let mut normal = size.map(|_| LogicalSize::new(w, h));
    let mut builder = WindowBuilder::new().with_title("Smia").with_inner_size(LogicalSize::new(w, h)).with_maximized(maximized);
    if let Some(s) = screen { builder = builder.with_position(tao::dpi::LogicalPosition::new(((s.width - w) / 2.0).max(0.0), ((s.height - h) / 2.0).max(0.0))); }
    let window = builder.with_min_inner_size(LogicalSize::new(620.0, 460.0)).with_decorations(problem.is_some()).with_window_icon(Icon::from_rgba(ICON_256.to_vec(), 256, 256).ok()).build(&events)?;
    let tray_proxy = events.create_proxy();
    let tray_proxy = std::sync::Mutex::new(tray_proxy);
    MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |e: MenuEvent| { if let Ok(p) = tray_proxy.lock() { let _ = p.send_event(format!("tray:{}", e.id.0)); } })));
    let mut tray = None;

    let origin = format!("http://127.0.0.1:{port}/");
    let inside = origin.clone();
    let builder = WebViewBuilder::new()
        // The window shows our own server and nothing else; other links open in the browser.
        .with_navigation_handler(move |url| { let ours = url.starts_with(&inside) || url == "about:blank"; if !ours { open_outside(&url); } ours })
        .with_new_window_req_handler(|url, _| { open_outside(&url); NewWindowResponse::Deny })
        .with_ipc_handler(move |request| { let _ = proxy.send_event(request.body().clone()); });
    let builder = match &problem {
        Some(text) => builder.with_html(format!("<meta charset=utf-8><body style='font:16px system-ui;padding:3em'><h1>Smia could not open the board</h1><p>{}</p>", text.replace('&', "&amp;").replace('<', "&lt;"))),
        None => builder.with_url(format!("{origin}app")),
    };
    #[cfg(target_os = "linux")]
    let _view = { use tao::platform::unix::WindowExtUnix; use wry::WebViewBuilderExtUnix; builder.build_gtk(window.default_vbox().ok_or("no window content")?)? };
    #[cfg(target_os = "linux")]
    {
        use wry::WebViewExtUnix;
        use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt};
        let web = _view.webview();
        if let Some(settings) = web.settings() {
            settings.set_enable_media_stream(true);
            settings.set_enable_webaudio(true);
        }
        let backend = backend.clone();
        let board = board.clone();
        let allowed = std::cell::Cell::new(false);
        web.connect_permission_request(move |view, request| {
            use gtk::prelude::*;
            // Only our own page, only while the owner has the window in front, only from our own server, and only once the owner said yes.
            let ours = view.uri().is_some_and(|uri| uri.starts_with(&origin));
            let toplevel = view.toplevel().and_then(|w| w.downcast::<gtk::Window>().ok());
            let in_front = toplevel.as_ref().is_some_and(|w| w.is_visible() && w.is_active());
            let microphone = request.downcast_ref::<UserMediaPermissionRequest>().is_some_and(|media| {
                // WebKitGTK exposes the display check only through its C API. The downcast
                // gives us a live user media request for the duration of this callback.
                use webkit2gtk::glib::object::ObjectType;
                media.is_for_audio_device() && !media.is_for_video_device()
                    && unsafe { webkit2gtk::ffi::webkit_user_media_permission_is_for_display_device(media.as_ptr()) == 0 }
            });
            let grant = ours && microphone && in_front && our_server(port, backend.child_id(), &board)
                && (allowed.get() || { let yes = allow_microphone(toplevel.as_ref()); allowed.set(yes); yes });
            if grant { request.allow(); } else { request.deny(); }
            true
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _view = builder.build(&window)?;

    events.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            // The tray icon is made once the loop runs, as GTK wants. Closing hides Smia there; only Exit ends it.
            Event::NewEvents(StartCause::Init) => {
                let menu = Menu::new();
                let open = MenuItem::with_id("open", "Open Smia", true, None);
                let exit = MenuItem::with_id("exit", "Exit Smia…", true, None);
                let _ = menu.append_items(&[&open, &PredefinedMenuItem::separator(), &exit]);
                if problem.is_some() || !tray_host() { return; } // nothing to keep running, or nowhere to show it
                tray = TrayIconBuilder::new().with_id("smia").with_title("Smia").with_menu(Box::new(menu)).with_tooltip("Smia").with_icon(tray_icon::Icon::from_rgba(ICON_64.to_vec(), 64, 64).expect("icon")).build().ok();
            }
            Event::UserEvent(m) => match m.as_str() {
                "tray:open" => {
                    window.set_visible(true); window.set_minimized(false); window.set_focus();
                    // Looked at beside the window, so it never waits for the server.
                    if problem.is_none() { let (backend, board) = (backend.clone(), board.clone()); std::thread::spawn(move || backend.revive(&board, port)); }
                }
                "tray:exit" => { window.set_visible(true); window.set_focus(); if sure_to_exit(&window, backend.owns()) { remember_window(&window, normal); tray.take(); *flow = ControlFlow::Exit; } }
                "drag" => { let _ = window.drag_window(); }
                "minimize" => window.set_minimized(true),
                "maximize" => window.set_maximized(!window.is_maximized()),
                // The page's light or dark colours, so open drop-down lists and the exit question match it.
                #[cfg(target_os = "linux")]
                "theme-dark" | "theme-light" => { use gtk::prelude::*; if let Some(s) = gtk::Settings::default() { s.set_gtk_application_prefer_dark_theme(m == "theme-dark"); } }
                // Elsewhere the system draws those lists itself.
                #[cfg(not(target_os = "linux"))]
                "theme-dark" | "theme-light" => {}
                "close" => if tray.is_some() { remember_window(&window, normal); window.set_visible(false); } else if problem.is_some() || sure_to_exit(&window, backend.owns()) { remember_window(&window, normal); *flow = ControlFlow::Exit; },
                "resize-n" => { let _ = window.drag_resize_window(ResizeDirection::North); }
                "resize-s" => { let _ = window.drag_resize_window(ResizeDirection::South); }
                "resize-e" => { let _ = window.drag_resize_window(ResizeDirection::East); }
                "resize-w" => { let _ = window.drag_resize_window(ResizeDirection::West); }
                "resize-se" => { let _ = window.drag_resize_window(ResizeDirection::SouthEast); }
                _ => {}
            },
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => if tray.is_some() { remember_window(&window, normal); window.set_visible(false); } else if problem.is_some() || sure_to_exit(&window, backend.owns()) { remember_window(&window, normal); *flow = ControlFlow::Exit; },
            // The size the owner gives it, remembered apart from maximized, so un-maximizing after a restart goes back to it.
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => if !window.is_maximized() && !window.is_minimized() && window.is_visible() {
                normal = Some(window.inner_size().to_logical::<f64>(window.scale_factor()));
            },
            Event::LoopDestroyed => backend.stop(),
            _ => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A program being started holds copies of this process's sockets for a moment, so a socket closed by one test could
    /// still answer in another. Tests that start Node, and the one about sockets, take turns.
    static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    fn turn() -> std::sync::MutexGuard<'static, ()> { TURN.lock().unwrap_or_else(|e| e.into_inner()) }

    #[test]
    fn listening_finds_only_listeners_on_the_port() {
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:BA0F 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1 0 100 0 0 10 0\n\
   1: 0100007F:BA0F 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 5555 1 0 20 4 30 10 -1\n\
   2: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 7777 1 0 100 0 0 10 0\n";
        assert_eq!(listening(table, 0xBA0F), vec![4242]);
        assert!(listening(table, 1).is_empty());
    }

    #[test]
    fn only_this_boards_server_counts() {
        let dir = env::temp_dir().join(format!("smia-desk-test-{}", std::process::id()));
        let other = dir.join("other");
        for d in [dir.join("board/server"), other.join("server")] { std::fs::create_dir_all(&d).unwrap(); }
        std::fs::write(dir.join("board/server/server.mjs"), "").unwrap();
        std::fs::write(other.join("server/server.mjs"), "").unwrap();
        let board = dir.join("board");
        assert!(runs_board_server(b"node\0server/server.mjs\0--with-parent\0", &board, &board));
        assert!(runs_board_server(format!("node\0{}\0", board.join("server/server.mjs").display()).as_bytes(), Path::new("/"), &board));
        assert!(!runs_board_server(b"node\0server/server.mjs\0", &other, &board), "another folder's server.mjs is not ours");
        assert!(!runs_board_server(b"python3\0-m\0http.server\0", &board, &board));
        assert!(!runs_board_server(b"node\0other.js\0server/server.mjs\0", &board, &board), "the board's script only as an argument of another script");
        assert!(!runs_board_server(b"node\0-e\0evil()\0server/server.mjs\0", &board, &board));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_node_itself_is_node() {
        for yes in ["/usr/bin/node", "/usr/bin/nodejs", "/home/x/.nvm/versions/node/v24/bin/node"] { assert!(is_node(Path::new(yes)), "{yes}"); }
        for no in ["/usr/bin/nodemon", "/tmp/node-evil", "/usr/bin/python3", "/tmp/nodejs2"] { assert!(!is_node(Path::new(no)), "{no}"); }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn nothing_is_loaded_from_an_unverified_listener() {
        let stranger = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = stranger.local_addr().unwrap().port();
        let board = env::temp_dir().join(format!("smia-desk-verify-{}", std::process::id()));
        assert!(verify_backend(port, None, &board).is_err(), "a stranger gets the problem page");
        // A child this window started that is not the listener (another server won the start) does not make the stranger ours.
        assert!(verify_backend(port, Some(1), &board).is_err());
        // The child this window started and that really listens: ours to stop on exit.
        assert_eq!(verify_backend(port, Some(std::process::id()), &board), Ok(true));
        drop(stranger);
        assert!(verify_backend(port, Some(std::process::id()), &board).is_err(), "nobody listens");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_stranger_on_the_port_is_not_our_server() {
        // Any program can answer with <title>Smia</title>; our_server looks at who really listens.
        let stranger = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = stranger.local_addr().unwrap().port();
        let board = env::temp_dir().join(format!("smia-desk-none-{}", std::process::id()));
        assert!(!our_server(port, None, &board));
        assert!(our_server(port, Some(std::process::id()), &board), "the process Smia started is trusted");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_server_is_ours_to_stop_only_when_our_child_listens() {
        let _turn = turn();
        // A real Node running a board's server/server.mjs (here a stand-in that only listens).
        let board = env::temp_dir().join(format!("smia-desk-own-{}", std::process::id()));
        std::fs::create_dir_all(board.join("server")).unwrap();
        std::fs::write(board.join("server/server.mjs"), "import net from 'node:net'; const s = net.createServer().listen(0, '127.0.0.1', () => console.log(s.address().port));").unwrap();
        std::fs::write(board.join("package.json"), "{}").unwrap();
        let Ok(mut node) = Command::new("node").arg("server/server.mjs").current_dir(&board).stdout(Stdio::piped()).spawn() else { return }; // no Node here
        let mut line = String::new();
        std::io::BufRead::read_line(&mut std::io::BufReader::new(node.stdout.take().unwrap()), &mut line).unwrap();
        let port: u16 = line.trim().parse().unwrap();
        assert_eq!(verify_backend(port, None, &board), Ok(false), "the owner's own board server is shared");
        assert_eq!(verify_backend(port, Some(1), &board), Ok(false), "a child of ours that lost the start does not own the winner");
        assert_eq!(verify_backend(port, Some(node.id()), &board), Ok(true));
        let _ = node.kill();
        let _ = node.wait();
        let _ = std::fs::remove_dir_all(&board);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_crashed_server_comes_back_once_when_smia_is_opened_again() {
        let _turn = turn();
        let board = env::temp_dir().join(format!("smia-desk-back-{}", std::process::id()));
        std::fs::create_dir_all(board.join("server")).unwrap();
        std::fs::write(board.join("package.json"), "{}").unwrap();
        // A stand-in that answers like the board and ends with its parent, as the real one does.
        std::fs::write(board.join("server/server.mjs"), "import http from 'node:http'; http.createServer((q, r) => r.end('<title>Smia</title>')).listen(process.env.TODO_PORT, '127.0.0.1'); process.stdin.on('end', () => process.exit()).resume();").unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let Ok(first) = start(&board, port) else { return }; // no Node here
        let backend = Backend::default();
        backend.take_over(Some(first), true);
        let was = backend.child_id().unwrap();
        backend.revive(&board, port);
        assert_eq!(backend.child_id(), Some(was), "a server that runs is left alone");
        { let mut c = backend.child.lock().unwrap(); let c = c.as_mut().unwrap(); c.kill().unwrap(); c.wait().unwrap(); }
        assert!(!ready(port));
        std::thread::scope(|s| { for _ in 0..3 { s.spawn(|| backend.revive(&board, port)); } });
        let now = backend.child_id().unwrap();
        assert_ne!(now, was);
        assert!(ready(port) && backend.owns(), "one verified server is back");
        backend.stop();
        assert!(!ready(port), "and it ends with Smia");
        let _ = std::fs::remove_dir_all(&board);
    }

    #[test]
    fn exit_says_what_really_stops() {
        assert!(exit_text(true).contains("stop"));
        assert!(exit_text(false).contains("keep running"));
        assert!(!exit_text(false).contains("stop until"));
    }

    #[cfg(unix)]
    #[test]
    fn second_start_gives_way_and_leaves_the_first_socket() {
        let _turn = turn();
        let dir = env::temp_dir().join(format!("smia-desk-lock-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // A socket file left by a Smia that crashed does not stop the next one.
        drop(std::os::unix::net::UnixListener::bind(dir.join("smia-7.sock")).unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        assert!(claim(&dir, 7, move || { let _ = tx.send(()); }));
        assert!(!claim(&dir, 7, || panic!("the second Smia must not listen")));
        rx.recv_timeout(Duration::from_secs(5)).expect("the first Smia was asked to show itself");
        assert!(std::os::unix::net::UnixStream::connect(dir.join("smia-7.sock")).is_ok(), "the first Smia's socket is still there");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
