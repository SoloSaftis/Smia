// Rasterize egui's final meshes when the desktop display is unavailable.
use super::*;
use eframe::egui::epaint::{ImageData, Primitive};
pub fn save(path: String, files: Vec<PathBuf>, split: bool) {
    let ctx = Context::default();
    style(&ctx);
    let mut app = Editor::new(None);
    app.appearance = Appearance::load();
    for p in files {
        app.open(p)
    }
    if split {
        app.i = 0;
        app.split()
    }
    render(ctx, app, path)
}
pub(super) fn render(ctx: Context, mut app: Editor, path: String) {
    let screen = Rect::from_min_size(Pos2::ZERO, vec2(1100., 720.));
    let mut atlas = ColorImage::filled([1, 1], Color32::WHITE);
    let mut pixels = image::RgbImage::new(1100, 720);
    for frame in 0..120 {
        let mut out = ctx.run_ui(
            RawInput {
                screen_rect: Some(screen),
                time: Some(frame as f64 / 60.),
                ..Default::default()
            },
            |ui| app.draw(ui),
        );
        for delta in out.textures_delta.set.drain().flat_map(|(_, v)| v) {
            let ImageData::Color(tex) = delta.image;
            if let Some([x, y]) = delta.pos {
                for j in 0..tex.height() {
                    for i in 0..tex.width() {
                        atlas[(x + i, y + j)] = tex[(i, j)]
                    }
                }
            } else {
                atlas = (*tex).clone()
            }
        }
        if frame != 119 {
            continue;
        }
        for item in ctx.tessellate(out.shapes, 1.) {
            let clip = screen.intersect(item.clip_rect);
            let Primitive::Mesh(m) = item.primitive else {
                continue;
            };
            for tri in m.indices.chunks_exact(3) {
                let [a, b, c] = [0, 1, 2].map(|i| m.vertices[tri[i] as usize]);
                let r = Rect::from_points(&[a.pos, b.pos, c.pos]).intersect(clip);
                let u = b.pos - a.pos;
                let v = c.pos - a.pos;
                let det = u.x * v.y - u.y * v.x;
                if det.abs() < 1e-6 {
                    continue;
                }
                for y in r.top().floor() as u32..r.bottom().ceil() as u32 {
                    for x in r.left().floor() as u32..r.right().ceil() as u32 {
                        let p = pos2(x as f32 + 0.5, y as f32 + 0.5) - a.pos;
                        let j = (p.x * v.y - p.y * v.x) / det;
                        let k = (u.x * p.y - u.y * p.x) / det;
                        let i = 1. - j - k;
                        if i.min(j).min(k) < -0.00001 {
                            continue;
                        }
                        let uv = a.uv + (b.uv - a.uv) * j + (c.uv - a.uv) * k;
                        let alpha = atlas[(
                            ((uv.x * atlas.width() as f32) as usize).min(atlas.width() - 1),
                            ((uv.y * atlas.height() as f32) as usize).min(atlas.height() - 1),
                        )]
                            .a() as f32
                            / 255.;
                        let color = |n: usize| {
                            alpha
                                * (a.color[n] as f32 * i
                                    + b.color[n] as f32 * j
                                    + c.color[n] as f32 * k)
                        };
                        let dest = pixels.get_pixel_mut(x, y);
                        for n in 0..3 {
                            dest[n] =
                                (color(n) + dest[n] as f32 * (1. - color(3) / 255.)).round() as u8;
                        }
                    }
                }
            }
        }
    }
    pixels.save(path).unwrap();
}
