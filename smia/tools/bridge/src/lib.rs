//! Inside Smia the tools have no files, no Git and no windows of their own. This is their way to the
//! board's server, which allows only the project the page was opened for.
#![cfg(target_arch = "wasm32")]
use base64::{Engine, engine::general_purpose::STANDARD};
use eframe::egui::Context;
pub use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use wasm_bindgen::prelude::*;

thread_local! {
    static CTX: RefCell<Option<Context>> = const { RefCell::new(None) };
    static WOKEN: Cell<bool> = const { Cell::new(false) };
    static NODES: RefCell<String> = const { RefCell::new(String::new()) };
    static ASKED: RefCell<Option<String>> = const { RefCell::new(None) };
}
fn window() -> web_sys::Window {
    web_sys::window().unwrap()
}
/// What the page was opened with: tool.html#tool&project&name&list
fn part(n: usize) -> String {
    let hash = window().location().hash().unwrap_or_default();
    let raw = hash.trim_start_matches('#').split('&').nth(n).unwrap_or("");
    js_sys::decode_uri_component(raw).map_or_else(|_| String::new(), String::from)
}
pub fn project() -> String {
    part(1)
}
pub fn name() -> String {
    Some(part(2)).filter(|s| !s.is_empty()).unwrap_or_else(project)
}
/// The project's list, which stays the same when its name is given to another project.
pub fn list() -> String {
    part(3)
}
pub struct Failed {
    pub missing: bool,
    pub text: String,
}
fn request(route: &str, later: bool) -> Result<web_sys::XmlHttpRequest, JsValue> {
    let x = web_sys::XmlHttpRequest::new()?;
    let key = String::from(js_sys::encode_uri_component(&project()));
    x.open_with_async("POST", &format!("/api/{key}/{route}"), later)?;
    x.set_request_header("x-todo", "1")?;
    if !list().is_empty() {
        x.set_request_header("x-todo-list", &list())?;
    }
    x.set_request_header("content-type", "application/json")?;
    Ok(x)
}
fn answer(x: &web_sys::XmlHttpRequest) -> Result<Value, Failed> {
    let code = x.status().unwrap_or(0);
    let body = x.response_text().ok().flatten().unwrap_or_default();
    let v: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
    if code == 200 {
        return Ok(v);
    }
    Err(Failed {
        missing: code == 404,
        text: v["error"].as_str().map_or_else(|| "Smia does not answer. Try again in a moment.".into(), String::from),
    })
}
fn lost(_: JsValue) -> Failed {
    Failed { missing: false, text: "Smia does not answer. Try again in a moment.".into() }
}
/// Quick questions, answered on the spot by the server on this same computer.
pub fn ask(route: &str, body: &Value) -> Result<Value, Failed> {
    let x = request(route, false).map_err(lost)?;
    x.send_with_opt_str(Some(&body.to_string())).map_err(lost)?;
    answer(&x)
}
/// Work that may take a while; the page stays usable.
pub fn ask_later(route: &str, body: &Value, then: impl FnOnce(Result<Value, Failed>) + 'static) {
    let x = match request(route, true) {
        Ok(x) => x,
        Err(e) => return then(Err(lost(e))),
    };
    let same = x.clone();
    let done = Closure::once_into_js(move || {
        then(answer(&same));
        repaint()
    });
    x.set_onloadend(Some(done.unchecked_ref()));
    let _ = x.send_with_opt_str(Some(&body.to_string()));
}
pub fn encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}
pub fn decode(v: &Value) -> Vec<u8> {
    STANDARD.decode(v.as_str().unwrap_or("")).unwrap_or_default()
}
fn repaint() {
    CTX.with_borrow(|c| {
        if let Some(c) = c {
            c.request_repaint()
        }
    })
}
/// Smia calls this when the tool comes into view.
#[wasm_bindgen]
pub fn wake() {
    WOKEN.set(true);
    repaint()
}
pub fn woken() -> bool {
    WOKEN.take()
}
/// Smia asks the editor to open a file of the project.
#[wasm_bindgen]
pub fn show_file(name: String) {
    ASKED.set(Some(name));
    repaint()
}
pub fn asked_file() -> Option<String> {
    ASKED.take()
}
/// What is on the screen, by name and place: how the tests find a button.
struct Names;
impl eframe::egui::plugin::Plugin for Names {
    fn debug_name(&self) -> &'static str {
        "names"
    }
    fn output_hook(&mut self, _: &Context, out: &mut eframe::egui::FullOutput) {
        let Some(t) = &out.platform_output.accesskit_update else { return };
        let list: Vec<Value> = t
            .nodes
            .iter()
            .filter_map(|(_, n)| {
                let b = n.bounds()?;
                let name = n.label().or(n.value()).unwrap_or_default();
                Some(json!({ "name": name, "role": format!("{:?}", n.role()), "off": n.is_disabled(), "on": format!("{:?}", n.toggled()), "x": (b.x0 + b.x1) / 2., "y": (b.y0 + b.y1) / 2., "w": b.x1 - b.x0, "h": b.y1 - b.y0 }))
            })
            .collect();
        NODES.set(json!(list).to_string())
    }
}
#[wasm_bindgen]
pub fn names() -> String {
    CTX.with_borrow(|c| {
        if let Some(c) = c {
            c.add_plugin(Names);
            c.enable_accesskit();
            c.request_repaint()
        }
    });
    NODES.with_borrow(|n| n.clone())
}
/// Read the clipboard; a browser may refuse, then None.
pub fn paste(then: impl FnOnce(Option<String>) + 'static) {
    wasm_bindgen_futures::spawn_local(async move {
        let got = async {
            let nav = js_sys::Reflect::get(&window(), &"navigator".into()).ok()?;
            let clip = js_sys::Reflect::get(&nav, &"clipboard".into()).ok()?;
            let read: js_sys::Function =
                js_sys::Reflect::get(&clip, &"readText".into()).ok()?.dyn_into().ok()?;
            let promise: js_sys::Promise = read.call0(&clip).ok()?.dyn_into().ok()?;
            wasm_bindgen_futures::JsFuture::from(promise).await.ok()?.as_string()
        }
        .await;
        then(got);
        repaint()
    })
}
pub fn dark() -> bool {
    window()
        .document()
        .and_then(|d| d.document_element())
        .is_some_and(|e| e.get_attribute("data-dark").as_deref() == Some("1"))
}
fn store() -> Option<web_sys::Storage> {
    window().local_storage().ok().flatten()
}
pub fn recall(key: &str) -> Option<String> {
    store()?.get_item(key).ok().flatten()
}
pub fn remember(key: &str, value: Option<&str>) -> bool {
    store().is_some_and(|s| match value {
        Some(v) => s.set_item(key, v).is_ok(),
        None => s.remove_item(key).is_ok(),
    })
}
/// The names of everything kept that starts like this.
pub fn kept(start: &str) -> Vec<String> {
    let Some(s) = store() else { return vec![] };
    (0..s.length().unwrap_or(0))
        .filter_map(|i| s.key(i).ok().flatten())
        .filter(|k| k.starts_with(start))
        .collect()
}
/// A name for this window that survives a reload, but is not shared with other windows.
pub fn session() -> String {
    let Some(s) = window().session_storage().ok().flatten() else { return "0".into() };
    if let Some(id) = s.get_item("smia-window").ok().flatten() {
        return id;
    }
    let id = format!("{:x}", (js_sys::Math::random() * 1e15) as u64);
    let _ = s.set_item("smia-window", &id);
    id
}
pub fn clock() -> f64 {
    js_sys::Date::now()
}
/// Called when the window goes away or out of sight.
pub fn on_leave(then: impl Fn() + 'static) {
    let f = Closure::<dyn Fn()>::new(then);
    let _ = window().add_event_listener_with_callback("pagehide", f.as_ref().unchecked_ref());
    f.forget()
}
/// When the page is hidden: another tab in front, the window minimized, or on its way out.
pub fn on_hidden(then: impl Fn() + 'static) {
    let f = Closure::<dyn Fn()>::new(move || {
        if window().document().is_some_and(|d| d.hidden()) {
            then()
        }
    });
    if let Some(d) = window().document() {
        let _ = d.add_event_listener_with_callback("visibilitychange", f.as_ref().unchecked_ref());
    }
    f.forget()
}
pub fn start(make: impl FnOnce(&eframe::CreationContext<'_>) -> Box<dyn eframe::App> + 'static) {
    let canvas = window()
        .document()
        .and_then(|d| d.get_element_by_id("tool"))
        .and_then(|e| e.dyn_into::<web_sys::HtmlCanvasElement>().ok())
        .expect("the page has a canvas");
    wasm_bindgen_futures::spawn_local(async move {
        let options = eframe::WebOptions::default();
        let made = eframe::WebRunner::new()
            .start(
                canvas,
                options,
                Box::new(move |cc| {
                    CTX.set(Some(cc.egui_ctx.clone()));
                    Ok(make(cc))
                }),
            )
            .await;
        if let Some(root) = window().document().and_then(|d| d.document_element()) {
            let _ = root.set_attribute("data-ready", if made.is_ok() { "1" } else { "failed" });
        }
    });
}
