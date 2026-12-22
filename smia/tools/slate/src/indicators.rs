use super::*;
use std::collections::BTreeSet;

// Each pair uses one bit in native preference order.
const PAIRS: [(char, char); 4] = [('(', ')'), ('[', ']'), ('{', '}'), ('<', '>')];
fn mask(enabled: [bool; 4]) -> u8 {
    enabled
        .into_iter()
        .enumerate()
        .fold(0, |bits, (n, on)| bits | ((on as u8) << n))
}

// Character indices for the layout, byte offsets for the document.
fn surrounding(text: &str, caret: usize, enabled: u8, code: bool) -> Option<(usize, usize)> {
    let mut stack = Vec::new();
    let mut quote = None;
    let mut escape = false;
    let mut comment = false;
    for (index, (offset, ch)) in text.char_indices().enumerate() {
        if ch == '\n' {
            comment = false;
            quote = None;
            escape = false;
            continue;
        }
        if comment {
            continue;
        }
        if let Some(q) = quote {
            if escape {
                escape = false
            } else if ch == '\\' {
                escape = true
            } else if ch == q {
                quote = None
            }
            continue;
        }
        if code && ch == '/' && text[offset..].starts_with("//") {
            comment = true;
            continue;
        }
        if code && matches!(ch, '"' | '\'' | '\x60') {
            quote = Some(ch);
            continue;
        }
        if let Some(n) = PAIRS.iter().position(|&(a, b)| ch == a || ch == b) {
            if enabled & (1 << n) == 0 {
                continue;
            }
            if ch == PAIRS[n].0 {
                stack.push((n, index, offset))
            } else if let Some(&(kind, start, byte)) = stack.last() {
                if kind != n {
                    stack.clear();
                    continue;
                }
                stack.pop();
                if byte <= caret && caret <= offset + 1 {
                    return Some((start, index));
                }
            }
        }
        if offset > caret && stack.is_empty() {
            break;
        }
    }
    None
}

fn guide_flags(enabled: bool, solid: bool) -> u8 {
    if !enabled {
        return 0;
    }
    let flags = 0x38 | 1;
    if solid { flags & 0xc7 } else { flags }
}
impl Editor {
    pub fn indicators(
        &self,
        ui: &Ui,
        index: usize,
        out: &text_edit::TextEditOutput,
        rect: Rect,
        full: Rect,
    ) {
        let d = &self.docs[index];
        let active = index == self.i;
        let p = ui.painter_at(rect);
        let gutter = ui.painter_at(full);
        let origin = out.galley_pos;
        let flags = guide_flags(self.guides, self.solid_guides);
        let pair = if active && self.brackets && d.a == d.b {
            surrounding(
                &d.text,
                d.b,
                mask([true, true, true, false]),
                d.lang() != "Plain Text",
            )
        } else {
            None
        };
        let mut ranges = d.extra.clone();
        ranges.push(d.range());
        ranges.sort_by_key(|r| r.start);
        let mut carets = BTreeSet::new();
        if active {
            let mut positions: Vec<_> = d.extra.iter().map(|r| r.end).chain([d.b]).collect();
            positions.sort_unstable();
            let (mut prev, mut line) = (0, 1);
            for pos in positions {
                line += d.text[prev..pos].matches('\n').count();
                carets.insert(line);
                prev = pos;
            }
        }
        let (mut line, mut byte, mut index, mut first) = (1, 0, 0, true);
        let mut selected = ranges.iter().peekable();
        for row in &out.galley.rows {
            let top = origin.y + row.pos.y;
            let bottom = top + row.size.y;
            if top > rect.bottom() {
                break;
            }
            let visible = bottom > rect.top();
            if visible && self.numbers {
                let current = carets.contains(&line);
                if current {
                    gutter.rect_filled(
                        Rect::from_min_max(pos2(full.left(), top), pos2(rect.left() - 5., bottom)),
                        0.,
                        self.colors.guide.gamma_multiply(0.3),
                    );
                }
                if first {
                    gutter.text(
                        pos2(rect.left() - 16., top),
                        Align2::RIGHT_TOP,
                        line.to_string(),
                        FontId::monospace(self.size),
                        if current {
                            self.colors.fg
                        } else {
                            self.colors.muted
                        },
                    );
                }
            }
            let mut leading = first;
            let mut col = 0;
            for g in &row.glyphs {
                let ch = g.chr;
                if visible {
                    let x = origin.x + row.pos.x + g.pos.x;
                    let end = x + g.advance_width;
                    if leading && matches!(ch, ' ' | '\t') {
                        if flags & 1 != 0 && col % self.tab == 0 {
                            if flags & 8 == 0 {
                                p.vline(x, top..=bottom, Stroke::new(1., self.colors.guide));
                            } else {
                                let mut y = top + 1.;
                                while y < bottom {
                                    p.vline(x, y..=y + 1., Stroke::new(1., self.colors.guide));
                                    y += 3.;
                                }
                            }
                        }
                        col += if ch == '\t' {
                            rules::tab_advance(col, self.tab)
                        } else {
                            1
                        };
                    } else {
                        leading = false
                    }
                    while selected.peek().is_some_and(|r| r.end <= byte) {
                        selected.next();
                    }
                    if selected.peek().is_some_and(|r| r.contains(&byte)) {
                        let mid = (top + bottom) * 0.5;
                        if ch == ' ' && self.whitespace & 2 != 0 {
                            p.circle_filled(pos2((x + end) * 0.5, mid), 1.1, self.colors.muted);
                        }
                        if ch == '\t' && self.whitespace & 1 != 0 {
                            p.arrow(
                                pos2(x + 2., mid),
                                vec2((end - x - 5.).max(1.), 0.),
                                Stroke::new(1., self.colors.muted),
                            );
                        }
                    }
                    if pair.is_some_and(|(a, b)| index == a || index == b) {
                        p.hline(x..=end, bottom - 1., Stroke::new(1., self.colors.caret));
                    }
                }
                index += 1;
                byte += ch.len_utf8();
            }
            first = row.ends_with_newline;
            if first {
                line += 1;
                index += 1;
                byte += 1
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guide_modes() {
        assert_eq!(guide_flags(true, false), 57);
        assert_eq!(guide_flags(false, true), 0);
        assert_eq!(guide_flags(true, true), 1);
    }
    #[test]
    fn bracket_bits() {
        let enabled = mask([true, true, true, false]);
        assert_eq!(enabled, 7);
        assert_eq!(surrounding("日{[x]}", 5, enabled, true), Some((2, 4)));
        assert_eq!(surrounding("<x>", 1, enabled, true), None);
        assert_eq!(surrounding("<x>", 1, 8, true), Some((0, 2)));
        assert_eq!(surrounding("(\")\")", 2, enabled, true), Some((0, 4)));
        assert_eq!(surrounding("{a//}\n}", 1, enabled, true), Some((0, 6)));
    }
}
