// Original pulley. Sweep the two cross-sections around the spindle, joining
// them with six webs. The OBJ and the renderer share one indexed triangle mesh.
(() => {
  'use strict';
  const points = [], faces = [];
  const segments = 144;
  function ring(profile) {
    return Array.from({length:segments}, (_,i) => {
      const a = (i + 3) * 2 * Math.PI / segments;
      return profile.map(([r,z]) => points.push([r*Math.cos(a),r*Math.sin(a),z]) - 1);
    });
  }
  function quad(a,b,c,d) {
    faces.push([a,b,c],[a,c,d]);
  }
  const hub = ring([[.15,-.24],[.18,-.27],[.31,-.27],[.34,-.24],[.34,-.09],
                    [.34,.09],[.34,.24],[.31,.27],[.18,.27],[.15,.24]]);
  const rim = ring([[.78,-.09],[.78,-.17],[.81,-.2],[.97,-.2],[1,-.17],[1,-.12],
                    [.91,-.07],[.91,.07],[1,.12],[1,.17],[.97,.2],[.81,.2],[.78,.17],[.78,.09]]);
  for (let i=0;i<segments;i++) {
    const next = (i+1)%segments;
    const spoke = i%24 < 6;
    for (const part of [hub,rim]) {
      const a = part[i], b = part[next];
      for (let j=0;j<a.length;j++) {
        const k = (j+1)%a.length;
        if (spoke && (part===hub ? j===4 : k===0)) continue;
        quad(a[j],b[j],b[k],a[k]);
      }
    }
    if (spoke) {
      const a=hub[i], b=hub[next], c=rim[i], d=rim[next];
      quad(a[4],b[4],d[0],c[0]);
      quad(a[5],c[13],d[13],b[5]);
      if (i%24===0) quad(a[4],c[0],c[13],a[5]);
      if (i%24===5) quad(b[4],b[5],d[13],d[0]);
    }
  }

  const save = document.getElementById('save');
  save.href = URL.createObjectURL(new Blob([
    'o SmiaPulley\n',
    ...points.map(p => 'v ' + p.map(x => x.toFixed(6)).join(' ') + '\n'),
    ...faces.map(f => 'f ' + f.map(x => x+1).join(' ') + '\n')
  ], {type:'text/plain'}));
  save.hidden = false;

  const canvas = document.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  // Orthographic projection with a depth buffer, independent of WebGL.
  const w = canvas.width = 930, h = canvas.height = 600;
  const pixels = ctx.createImageData(w,h), depth = new Float32Array(w*h);
  const screen = points.map(() => new Float64Array(3));
  let yaw, pitch, zoom, pending;
  function reset() {
    yaw = -.68;
    pitch = .42;
    zoom = 1;
  }
  function draw() {
    pending = false;
    const cy=Math.cos(yaw), sy=Math.sin(yaw), cx=Math.cos(pitch), sx=Math.sin(pitch);
    const scale=h*.432*zoom;
    points.forEach(([x,y,z],i) => {
      const p=screen[i], t=z*cy-x*sy;
      p[0]=w/2+scale*(x*cy+z*sy);
      p[1]=h/2-scale*(y*cx-t*sx);
      p[2]=scale*(y*sx+t*cx);
    });
    depth.fill(-Infinity);
    pixels.data.fill(0);
    for (const [i,j,k] of faces) triangle(screen[i],screen[j],screen[k]);
    ctx.putImageData(pixels,0,0);
  }
  function triangle(a,b,c) {
    const u=b[0]-a[0], v=b[1]-a[1], s=c[0]-a[0], t=c[1]-a[1];
    const area=v*s-u*t;
    if (area < .001) return;
    const dz=b[2]-a[2], ez=c[2]-a[2];
    const nx=t*dz-v*ez, ny=s*dz-u*ez;
    const length=Math.hypot(nx,ny,area);
    const light=Math.max(0,(-.44*nx+.77*ny+.46*area)/length);
    const highlight=105*Math.pow(Math.max(0,(-.26*nx+.45*ny+.85*area)/length),24);
    const r=24+78*light+highlight, g=58+149*light+highlight, blue=129+120*light+highlight;
    const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))), x1=Math.min(w-1,Math.max(a[0],b[0],c[0]));
    const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1]))), y1=Math.min(h-1,Math.max(a[1],b[1],c[1]));
    for (let y=y0;y<=y1;y++) {
      for (let x=x0;x<=x1;x++) {
        const m=(y-a[1])*s-(x-a[0])*t, n=(x-a[0])*v-(y-a[1])*u;
        if (m<-.0001 || n<-.0001 || m+n>area+.0001) continue;
        const index=y*w+x;
        const z=a[2]+(m*dz+n*ez)/area;
        if (z<=depth[index]) continue;
        depth[index]=z;
        const p=index*4;
        pixels.data[p]=r;
        pixels.data[p+1]=g;
        pixels.data[p+2]=blue;
        pixels.data[p+3]=255;
      }
    }
  }
  function queueDraw() {
    if (!pending) requestAnimationFrame(draw);
    pending=true;
  }
  const actions = {
    ArrowLeft:()=>yaw-=.25, ArrowRight:()=>yaw+=.25,
    ArrowUp:()=>pitch-=.25, ArrowDown:()=>pitch+=.25,
    '-':()=>zoom=Math.max(.55,zoom-.15), '+':()=>zoom=Math.min(1.65,zoom+.15),
    Home:reset
  };
  document.querySelectorAll('.controls button').forEach((button,i) => {
    button.onclick = () => { Object.values(actions)[i](); queueDraw(); };
  });
  canvas.onkeydown = event => {
    const key = event.key==='=' ? '+' : event.key;
    if (event.ctrlKey || event.altKey || event.metaKey || !Object.hasOwn(actions,key)) return;
    event.preventDefault();
    actions[key]();
    queueDraw();
  };
  let drag;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY};
  };
  canvas.onlostpointercapture = () => drag=null;
  canvas.onpointermove = e => {
    if (drag?.id!==e.pointerId) return;
    yaw+=(e.clientX-drag.x)*.014;
    pitch+=(e.clientY-drag.y)*.014;
    drag.x=e.clientX;
    drag.y=e.clientY;
    queueDraw();
  };
  reset();
  draw();
  document.getElementById('still').hidden=true;
  document.getElementById('interactive').hidden=false;
})();
