use super::*;
use std::{collections::BTreeSet, time::Duration};
#[derive(Default)]
pub struct Completion {
    owner: Option<(u64, usize)>,
    start: usize,
    words: Vec<String>,
    index: usize,
    due: f64,
}
fn identifier(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}
impl Completion {
    pub fn clear(&mut self) {
        *self = Self::default()
    }
    pub fn suggest(&mut self, c: &Context, d: &Doc, manual: bool) {
        self.clear();
        if d.a != d.b
            || !d.extra.is_empty()
            || (!manual && (d.lang() == "Plain Text" || d.text.len() >= 4194304))
        {
            return;
        }
        let start = d.text[..d.b].trim_end_matches(identifier).len();
        let prefix = &d.text[start..d.b];
        if !manual && prefix.is_empty() {
            return;
        }
        let lower = prefix.to_lowercase();
        let mut words = BTreeSet::new();
        let known: Vec<&str> = syntax::words(d.syntax()).collect();
        for w in known
            .into_iter()
            .chain(d.text.split(|ch| !identifier(ch)))
        {
            if w.len() > prefix.len() && w.len() < 128 && w.to_lowercase().starts_with(&lower) {
                words.insert(w.to_owned());
                if words.len() >= 100 {
                    break;
                }
            }
        }
        if words.is_empty() {
            return;
        }
        self.words = words.into_iter().collect();
        self.words
            .sort_by_key(|s| (!s.starts_with(prefix), s.len()));
        self.words.truncate(8);
        self.owner = Some((d.id, d.b));
        self.start = start;
        let delay = if manual { 0 } else { 50u64.clamp(10, 1000) };
        self.due = c.input(|i| i.time) + delay as f64 / 1000.;
        c.request_repaint_after(Duration::from_millis(delay));
    }
    fn commit(&mut self, c: &Context, d: &mut Doc) {
        if self.owner == Some((d.id, d.b))
            && self.start <= d.b
            && d.text.is_char_boundary(self.start)
        {
            d.a = self.start;
            d.insert(c, &self.words[self.index], 0);
        }
        self.clear()
    }
    pub fn keys(&mut self, c: &Context, d: &mut Doc) -> bool {
        if self.owner.is_none() {
            return false;
        }
        if self.owner != Some((d.id, d.b)) || !c.memory(|m| m.has_focus(Id::unique(d.id))) {
            self.clear();
            return false;
        }
        let mut commit = false;
        let handled = c.input_mut(|i| {
            if i.consume_key(Modifiers::NONE, Key::Escape) {
                self.clear();
                return true;
            }
            if i.time < self.due {
                return false;
            }
            if i.consume_key(Modifiers::NONE, Key::ArrowDown) {
                self.index = (self.index + 1).min(self.words.len() - 1);
                return true;
            }
            if i.consume_key(Modifiers::NONE, Key::ArrowUp) {
                self.index = self.index.saturating_sub(1);
                return true;
            }
            commit = i.consume_key(Modifiers::NONE, Key::Tab)
                || i.consume_key(Modifiers::NONE, Key::Enter);
            commit
        });
        if commit {
            self.commit(c, d)
        }
        handled
    }
    pub fn draw(&mut self, ui: &Ui, d: &mut Doc, res: &text_edit::TextEditOutput) {
        let c = ui.ctx();
        if res.response.changed() {
            self.suggest(c, d, false)
        }
        if self.owner.is_none() {
            return;
        }
        if self.owner != Some((d.id, d.b)) || d.a != d.b || !res.response.has_focus() {
            self.clear();
            return;
        }
        if c.input(|i| i.time) < self.due {
            return;
        }
        let Some(r) = res.cursor_range else { return };
        let caret = res
            .galley
            .pos_from_cursor(r.primary)
            .translate(res.galley_pos.to_vec2());
        let screen = c.content_rect();
        let height = self.words.len() as f32 * 25. + 14.;
        let pos = pos2(
            caret.left().min(screen.right() - 255.),
            if caret.bottom() + height < screen.bottom() {
                caret.bottom()
            } else {
                caret.top() - height
            },
        );
        let mut chosen = None;
        let area = Area::new(Id::unique("completions"))
            .order(Order::Foreground)
            .fixed_pos(pos)
            .movable(false)
            .show(c, |ui| {
                Frame::popup(ui.style())
                    .fill(ui.visuals().window_fill)
                    .show(ui, |ui| {
                        ui.set_width(230.);
                        for (i, word) in self.words.iter().enumerate() {
                            if ui
                                .add_sized(
                                    [230., 22.],
                                    Button::new(RichText::new(word).monospace())
                                        .truncate()
                                        .selected(i == self.index),
                                )
                                .clicked()
                            {
                                chosen = Some(i)
                            }
                        }
                    });
            });
        if let Some(i) = chosen {
            self.index = i;
            self.commit(c, d);
            res.response.request_focus()
        } else if area.response.clicked_elsewhere() {
            self.clear()
        }
    }
}
