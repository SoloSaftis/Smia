use super::*;
use std::ops::Range;

impl Doc {
    fn set_ranges(&mut self, c: &Context, mut ranges: Vec<Range<usize>>) {
        if let Some(primary) = ranges.pop() {
            self.select(c, primary.start, primary.end);
            self.extra = ranges;
        }
    }
    pub fn occurrences(&mut self, c: &Context, all: bool) {
        if self.a == self.b {
            let word = |ch: char| ch.is_alphanumeric() || ch == '_';
            let left = self.text[..self.b].trim_end_matches(word).len();
            let right = self.text.len() - self.text[self.b..].trim_start_matches(word).len();
            if left == right {
                return;
            }
            self.select(c, left, right);
            if !all {
                return;
            }
        }
        let current = self.range();
        let needle = &self.text[current.clone()];
        let matches = self.text.match_indices(needle).map(|(i, s)| i..i + s.len());
        if all {
            self.set_ranges(c, matches.collect());
            return;
        }
        let next = matches
            .filter(|r| r.start >= current.end || r.end <= current.start)
            .filter(|r| {
                !self
                    .extra
                    .iter()
                    .any(|x| x.start < r.end && x.end > r.start)
            })
            .min_by_key(|r| (r.start < current.end, r.start));
        if let Some(r) = next {
            let mut ranges = std::mem::take(&mut self.extra);
            ranges.push(current);
            ranges.push(r);
            self.set_ranges(c, ranges)
        }
    }
    pub fn split_lines(&mut self, c: &Context) {
        let mut ranges = vec![];
        let mut start = self.range().start;
        for line in self.text[self.range()].split_inclusive('\n') {
            let end = start + line.trim_end_matches('\n').len();
            ranges.push(start..end);
            start += line.len();
        }
        self.set_ranges(c, ranges)
    }
    fn replace_many(&mut self, c: &Context, text: &str, key: Option<Key>) {
        let mut ranges = std::mem::take(&mut self.extra);
        ranges.push(self.range());
        ranges.sort_by_key(|r| r.start);
        let mut new = String::with_capacity(self.text.len());
        let mut last = 0;
        let mut cursors = vec![];
        for mut r in ranges {
            if r.is_empty() {
                if key == Some(Key::Backspace) {
                    r.start = self.text[..r.start]
                        .char_indices()
                        .next_back()
                        .map_or(0, |(i, _)| i)
                }
                if key == Some(Key::Delete) {
                    r.end += self.text[r.end..].chars().next().map_or(0, char::len_utf8)
                }
            }
            if r.start < last {
                continue;
            }
            new.push_str(&self.text[last..r.start]);
            new.push_str(text);
            last = r.end;
            let pos = new.len();
            if cursors.last() != Some(&(pos..pos)) {
                cursors.push(pos..pos)
            }
        }
        new.push_str(&self.text[last..]);
        self.text = new;
        self.set_ranges(c, cursors)
    }
    pub fn multi_keys(&mut self, c: &Context, tab: &str) -> bool {
        if self.extra.is_empty() {
            return false;
        }
        let mut edits = Vec::new();
        c.input_mut(|i| {
            i.events.retain(|e| {
                let edit = match e {
                    Event::Text(s) | Event::Paste(s) => (s.clone(), None),
                    Event::Key {
                        pressed: true,
                        key,
                        modifiers,
                        ..
                    } if !modifiers.command => match key {
                        Key::Enter => ("\n".into(), None),
                        Key::Tab => (tab.to_owned(), None),
                        Key::Backspace | Key::Delete => (String::new(), Some(*key)),
                        _ => return true,
                    },
                    _ => return true,
                };
                edits.push(edit);
                false
            })
        });
        for (text, key) in &edits {
            self.replace_many(c, text, *key)
        }
        !edits.is_empty()
    }
    pub fn paint_extra(&self, p: &Painter, galley: &Galley, origin: Pos2, caret: Color32) {
        let mut ranges = self.extra.clone();
        ranges.sort_by_key(|r| r.start);
        let mut prev = 0;
        let mut count = 0;
        for range in ranges {
            if range.start < prev || range.end > self.text.len() {
                continue;
            }
            count += self.text[prev..range.start].chars().count();
            let a = galley
                .pos_from_cursor(CCursor::new(count))
                .translate(origin.to_vec2());
            count += self.text[range.clone()].chars().count();
            let b = galley
                .pos_from_cursor(CCursor::new(count))
                .translate(origin.to_vec2());
            prev = range.end;
            if !range.is_empty() {
                let fill = caret.gamma_multiply(0.3);
                if a.top() == b.top() {
                    p.rect_filled(Rect::from_min_max(a.min, b.max), 0., fill);
                } else {
                    let clip = p.clip_rect();
                    for (start, end) in [
                        (a.min, pos2(clip.right(), a.bottom())),
                        (pos2(clip.left(), a.bottom()), pos2(clip.right(), b.top())),
                        (pos2(clip.left(), b.top()), b.max),
                    ] {
                        if end.y > start.y {
                            p.rect_filled(Rect::from_min_max(start, end), 0., fill);
                        }
                    }
                }
            }
            p.line_segment([b.left_top(), b.left_bottom()], Stroke::new(1., caret));
        }
    }
}
