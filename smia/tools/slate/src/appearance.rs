use super::*;
use Color32 as C;
use crate::themes::THEMES;
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Appearance {
    window: usize,
    scheme: usize,
}
const WINDOWS: [&str; 3] = ["Automatic", "Light", "Dark"];
/// Smia's own; the many others are in themes.rs and count on from here.
const OWN: [&str; 4] = ["As Smia", "Smia Dark", "Smia Light", "Warm"];
fn scheme_name(i: usize) -> &'static str {
    OWN.get(i).copied().unwrap_or_else(|| THEMES[i - OWN.len()].name)
}
fn scheme_count() -> usize {
    OWN.len() + THEMES.len()
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Palette {
    pub bar: C,
    pub side: C,
    pub label: C,
    pub quiet: C,
    pub accent: C,
    pub bg: C,
    pub fg: C,
    pub muted: C,
    pub caret: C,
    pub kind: C,
    pub selection: C,
    pub string: C,
    pub number: C,
    pub function: C,
    pub keyword: C,
    pub guide: C,
    pub line: C,
    pub hover: C,
    pub chosen: C,
    pub dark: bool,
}
#[cfg(not(target_arch = "wasm32"))]
fn system_dark(name: &str, system: Option<Theme>, bg: C) -> bool {
    match name {
        "Adwaita" | "HighConstrast" | "Raleigh" | "Ambiance" | "Radiance" | "Yaru" => false,
        n if n.starts_with("Yaru-") => n.ends_with("-dark"),
        n if n.to_ascii_lowercase().ends_with("-dark") || n.ends_with(":dark") => true,
        n if n.ends_with(":light") => false,
        _ => system.map_or_else(
            || [bg.r(), bg.g(), bg.b()].iter().all(|&v| v < 128),
            |t| t == Theme::Dark,
        ),
    }
}
impl Appearance {
    pub fn resolve(self, system: bool) -> Palette {
        let dark = match self.window {
            0 => system,
            2 => true,
            _ => false,
        };
        // The text area: as the window, or a choice of its own.
        let night = match self.scheme {
            0 => dark,
            1 | 3 => true,
            2 => false,
            n => THEMES[n - OWN.len()].dark,
        };
        let rgb = C::from_rgb;
        let (k, e) = (look::colors(dark), look::colors(night));
        let code = look::code(night);
        let mut p = Palette {
            dark,
            bar: k.side,
            side: k.bg,
            label: k.fg,
            quiet: k.muted,
            accent: k.on,
            line: k.line,
            hover: k.hover,
            chosen: k.on_bg,
            bg: if night { e.bg } else { e.card },
            fg: e.fg,
            muted: if night { rgb(138, 146, 158) } else { e.muted },
            caret: e.on,
            kind: e.on,
            selection: if night { rgb(28, 74, 58) } else { rgb(196, 232, 216) },
            string: code[2],
            number: code[3],
            function: code[6],
            keyword: code[4],
            guide: if night { C::from_white_alpha(30) } else { C::from_black_alpha(34) },
        };
        if self.scheme == 3 {
            p.bg = rgb(33, 28, 24);
            p.fg = rgb(240, 230, 216);
            p.muted = rgb(163, 148, 130);
            p.selection = rgb(78, 60, 42);
            p.keyword = rgb(240, 150, 130);
            p.string = rgb(196, 206, 130);
            p.number = rgb(236, 180, 110);
            p.function = rgb(240, 200, 130);
            p.caret = rgb(255, 180, 92);
            p.kind = p.caret;
        }
        if self.scheme >= OWN.len() {
            let at = |i: usize| {
                let n = THEMES[self.scheme - OWN.len()].colors[i];
                rgb((n >> 16) as u8, (n >> 8) as u8, n as u8)
            };
            p.bg = at(0);
            p.fg = at(1);
            p.muted = at(2);
            p.caret = at(3);
            p.selection = at(4);
            p.string = at(5);
            p.number = at(6);
            p.function = at(7);
            p.keyword = at(8);
            p.kind = at(9);
        }
        p
    }
    #[cfg(target_arch = "wasm32")]
    pub fn palette(self, _: &Context) -> Palette {
        self.resolve(bridge::dark())
    }
    #[cfg(not(target_arch = "wasm32"))]
    pub fn palette(self, c: &Context) -> Palette {
        let gtk = std::env::var("GTK_THEME").unwrap_or_default();
        self.resolve(system_dark(
            &gtk,
            c.system_theme(),
            if c.theme() == Theme::Dark {
                C::BLACK
            } else {
                C::WHITE
            },
        ))
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn path() -> Option<PathBuf> {
        let root = std::env::var_os("XDG_CONFIG_HOME")
            .filter(|p| Path::new(p).is_absolute())
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".config")))?;
        Some(root.join("slate-editor/appearance"))
    }
    pub fn load() -> Self {
        #[cfg(target_arch = "wasm32")]
        let text = bridge::recall("smia-slate-look").unwrap_or_default();
        #[cfg(not(target_arch = "wasm32"))]
        let text = Self::path()
            .and_then(|p| fs::read_to_string(p).ok())
            .unwrap_or_default();
        let mut lines = text.lines();
        let window = lines
            .next()
            .and_then(|n| WINDOWS.iter().position(|&s| s == n))
            .unwrap_or(0);
        let scheme = lines
            .next()
            .and_then(|n| (0..scheme_count()).find(|&i| scheme_name(i) == n))
            .unwrap_or(0);
        Self { window, scheme }
    }
    #[cfg(target_arch = "wasm32")]
    fn persist(self) -> std::io::Result<()> {
        let text = format!("{}\n{}\n", WINDOWS[self.window], scheme_name(self.scheme));
        if bridge::remember("smia-slate-look", Some(&text)) {
            Ok(())
        } else {
            Err(std::io::Error::other("Not kept"))
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    fn persist(self) -> std::io::Result<()> {
        let path = Self::path().ok_or_else(|| std::io::Error::other("No settings folder"))?;
        fs::create_dir_all(path.parent().unwrap())?;
        let previous = fs::read(&path).ok();
        storage::save(
            &path,
            format!("{}\n{}\n", WINDOWS[self.window], scheme_name(self.scheme)).as_bytes(),
            previous.as_deref(),
        )
    }
}
impl Palette {
    pub fn apply(self, c: &Context) {
        look::apply(c, self.dark);
        c.global_style_mut(|s| s.visuals.text_cursor.blink = false);
    }
}
impl Editor {
    /// The colours of the text, each with a little sample; the text beside it changes at once.
    pub fn theme_list(&mut self, ui: &mut Ui) {
        let before = self.appearance;
        let mut done = false;
        ui.horizontal(|ui| {
            ui.heading("Colors");
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                done = ui.button("Done").clicked()
            });
        });
        ui.add_space(4.);
        let field = ui.add(TextEdit::singleline(&mut self.q).hint_text("Find a theme…").desired_width(f32::INFINITY));
        if self.query_focus {
            field.request_focus();
            self.query_focus = false
        }
        let words = self.q.to_lowercase();
        let system = self.colors.dark;
        let mut shown: Vec<(&str, usize)> = vec![];
        for (group, dark) in [("Smia", None), ("Classic", Some(true)), ("Classic", Some(false)), ("VS Code", Some(true)), ("VS Code", Some(false))] {
            for i in 0..scheme_count() {
                let fits = match i.checked_sub(OWN.len()) {
                    None => dark.is_none(),
                    Some(n) if THEMES[n].group == "Smia" => dark.is_none() && group == "Smia",
                    Some(n) => Some(THEMES[n].dark) == dark && group.starts_with(THEMES[n].group),
                };
                if fits && (scheme_name(i).to_lowercase().contains(&words) || group.to_lowercase().contains(&words)) {
                    shown.push((group, i))
                }
            }
        }
        let step = ui.input_mut(|i| {
            i.consume_key(Modifiers::NONE, Key::ArrowDown) as isize - i.consume_key(Modifiers::NONE, Key::ArrowUp) as isize
        });
        if step != 0 && !shown.is_empty() {
            let at = shown.iter().position(|(_, i)| *i == self.appearance.scheme);
            let next = at.map_or(0, |a| (a as isize + step).rem_euclid(shown.len() as isize) as usize);
            self.appearance.scheme = shown[next].1;
        }
        done |= ui.input(|i| i.key_pressed(Key::Enter));
        ui.add_space(4.);
        ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
            let mut last = ("", false);
            for (group, i) in shown {
                let p = Appearance { window: self.appearance.window, scheme: i }.resolve(system);
                let dark = i >= OWN.len() && THEMES[i - OWN.len()].group != "Smia" && THEMES[i - OWN.len()].dark;
                if last != (group, dark) {
                    last = (group, dark);
                    ui.add_space(8.);
                    let tone = if group == "Smia" { "" } else if dark { " · dark" } else { " · light" };
                    ui.label(RichText::new(format!("{group}{tone}")).small().color(self.colors.quiet));
                }
                let (r, res) = ui.allocate_exact_size(vec2(ui.available_width(), 34.), Sense::click());
                let on = i == self.appearance.scheme;
                res.widget_info(|| WidgetInfo::selected(Role::RadioButton, true, on, scheme_name(i)));
                let at = ui.painter();
                let glow = ui.ctx().animate_bool(res.id, res.hovered());
                at.rect_filled(r, 7., if on { self.colors.chosen } else { self.colors.hover.gamma_multiply(glow) });
                let s = Rect::from_min_size(r.min + vec2(7., 6.), vec2(44., 22.));
                at.rect(s, 5., p.bg, Stroke::new(1., self.colors.line), StrokeKind::Outside);
                for (x, y, w, c) in [(6., 6., 9., p.keyword), (18., 6., 13., p.function), (6., 11., 17., p.string), (26., 11., 8., p.number), (6., 16., 12., p.muted), (21., 16., 11., p.fg)] {
                    at.rect_filled(Rect::from_min_size(s.min + vec2(x, y - 1.), vec2(w, 2.)), 1., c);
                }
                at.text(r.left_center() + vec2(62., 0.), Align2::LEFT_CENTER, scheme_name(i), FontId::proportional(14.), if on { self.colors.accent } else { self.colors.label });
                if on && step != 0 {
                    res.scroll_to_me(None)
                }
                if res.clicked() {
                    self.appearance.scheme = i
                }
            }
        });
        if before != self.appearance {
            if self.persist_appearance && self.appearance.persist().is_err() {
                self.msg = "Colors changed for this session only".into()
            }
            ui.ctx().request_repaint();
        }
        if done {
            self.panel.clear();
            self.focus = true
        }
    }
    pub fn appearance_panel(&mut self, ui: &mut Ui) {
        let before = self.appearance;
        let mut close = false;
        ui.horizontal_wrapped(|ui| {
            ui.strong("Window theme");
            for (i, name) in WINDOWS.iter().enumerate() {
                ui.selectable_value(&mut self.appearance.window, i, *name);
            }
            close = ui.button("Done").clicked()
        });
        if before != self.appearance {
            if self.persist_appearance && self.appearance.persist().is_err() {
                self.msg = "Appearance changed for this session only".into()
            }
            ui.ctx().request_repaint();
        }
        if close {
            self.panel.clear();
            self.focus = true
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent() {
        let defaults = Appearance::default();
        assert!(!defaults.resolve(false).dark);
        assert_eq!(defaults.resolve(false).bg, look::LIGHT.card);
        assert_eq!(defaults.resolve(true).bg, look::DARK.bg);
        let auto = Appearance {
            window: 2,
            scheme: 1,
        };
        assert!(auto.resolve(false).dark);
        assert_eq!(auto.resolve(false).bg, look::DARK.bg);
        assert_eq!(
            Appearance {
                window: 1,
                scheme: 3
            }
            .resolve(true)
            .bg,
            C::from_rgb(33, 28, 24)
        );
    }
    #[test]
    fn every_theme_can_be_chosen_and_read() {
        assert!(THEMES.len() >= 60);
        let mut names = std::collections::HashSet::new();
        let light = |c: C| {
            let f = |v: u8| (v as f32 / 255.).powf(2.2);
            0.2126 * f(c.r()) + 0.7152 * f(c.g()) + 0.0722 * f(c.b())
        };
        for i in 0..scheme_count() {
            assert!(names.insert(scheme_name(i)), "{} twice", scheme_name(i));
            let p = Appearance { window: 0, scheme: i }.resolve(true);
            for c in [p.fg, p.string, p.number, p.function, p.keyword, p.kind] {
                let (a, b) = (light(c).max(light(p.bg)), light(c).min(light(p.bg)));
                assert!((a + 0.05) / (b + 0.05) > 1.8, "{} cannot be read", scheme_name(i));
            }
        }
    }
    #[test]
    fn desktop_rules() {
        assert!(!system_dark("Adwaita", None, C::BLACK));
        assert!(system_dark("Yaru-blue-dark", None, C::WHITE));
        assert!(!system_dark("Yaru-blue-DARK", None, C::BLACK));
        assert!(system_dark("Other-DARK", None, C::WHITE));
        assert!(system_dark("", None, C::from_gray(127)));
        assert!(!system_dark("", None, C::from_rgb(127, 128, 127)));
    }
    #[test]
    fn preview() {
        for (i, window, scheme) in [(1, 1, 2), (2, 2, 3), (3, 1, 0)] {
            let ctx = Context::default();
            let mut app = Editor::new(None);
            app.appearance = Appearance { window, scheme };
            app.open("src/appearance.rs".into());
            app.panel = "Colors…".into();
            offscreen::render(ctx, app, std::env::temp_dir().join(format!("slate-palette-{i}.png")).display().to_string());
        }
    }
}
