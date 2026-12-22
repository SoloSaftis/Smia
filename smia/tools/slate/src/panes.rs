use super::*;
impl Editor {
    pub fn split(&mut self) {
        if self.panes.is_some() {
            return;
        }
        let first = self.i;
        if self.docs.len() == 1 {
            self.push(Doc::default());
            self.i = first;
        }
        self.panes = Some([
            self.docs[first].id,
            self.docs[(first + 1) % self.docs.len()].id,
        ]);
        self.focus = true;
    }
    pub fn workspace(&mut self, ui: &mut Ui) {
        let Some(mut ids) = self.panes else {
            return self.edit(ui, self.i);
        };
        if self.docs.len() < 2 {
            self.panes = None;
            return self.edit(ui, self.i);
        }
        let current = self.docs[self.i].id;
        if !ids.contains(&current) {
            ids[self.active_side] = current
        }
        self.active_side = usize::from(ids[1] == current);
        let other = 1 - self.active_side;
        if !self.docs.iter().any(|d| d.id == ids[other]) {
            ids[other] = self.docs[(self.i + 1) % self.docs.len()].id
        }
        self.panes = Some(ids);
        let rect = ui.available_rect_before_wrap();
        let x = rect.center().x;
        ui.painter()
            .vline(x, rect.y_range(), Stroke::new(2., self.colors.side));
        for (side, id) in ids.into_iter().enumerate() {
            let index = self.docs.iter().position(|d| d.id == id).unwrap();
            let mut r = rect;
            if side == 0 {
                r.max.x = x - 1.
            } else {
                r.min.x = x + 1.
            }
            // A question on the screen disables the editor: then a click beside it must not change the file it is about.
            if ui.is_enabled() && ui.input(|i| {
                i.pointer.any_pressed() && i.pointer.interact_pos().is_some_and(|p| r.contains(p))
            }) && ui.rect_contains_pointer(r)
            {
                self.i = index;
                self.active_side = side;
            }
            let header = Rect::from_min_size(r.min, vec2(r.width(), 24.));
            let painter = ui.painter_at(header);
            painter.rect_filled(header, 0., self.colors.bar);
            painter.text(
                header.left_center() + vec2(12., 0.),
                Align2::LEFT_CENTER,
                self.docs[index].name(),
                FontId::proportional(12.),
                if index == self.i {
                    self.colors.accent
                } else {
                    self.colors.quiet
                },
            );
            r.min.y += 24.;
            ui.scope_builder(UiBuilder::new().max_rect(r), |ui| {
                ui.set_clip_rect(r);
                self.edit(ui, index)
            });
        }
    }
}
