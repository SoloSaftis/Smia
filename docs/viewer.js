// Adapted from Smia's camera and the site's software triangle renderer.
// The same indexed mesh supplies the picture, outlines and measured views.
(() => {
  'use strict';

  function crownMesh(bytes) {
    const data = new DataView(bytes);
    const points=[], normals=[], faces=[], materials=[];
    // Each Sculta GLB primitive keeps its own colour (converted to sRGB),
    // metalness, roughness, Y-up coordinates, smooth normals and indices.
    let at=0;
    while (at<bytes.byteLength) {
      const count=data.getUint16(at,true), indices=data.getUint16(at+2,true);
      const material=materials.push(Array.from(new Uint8Array(bytes,at+4,5)))-1;
      at+=10;
      const coords=new Int16Array(bytes,at,3*count);
      at+=coords.byteLength;
      const ns=new Int8Array(bytes,at,3*count);
      at+=ns.byteLength + ns.byteLength%2;
      const ix=new Uint16Array(bytes,at,indices);
      at+=ix.byteLength;
      const base=points.length;
      for (let i=0;i<coords.length;i+=3) {
        points.push([coords[i]/200,coords[i+1]/200,coords[i+2]/200]); // mm
        normals.push([ns[i]/127,ns[i+1]/127,ns[i+2]/127]);
      }
      for (let i=0;i<indices;i+=3) faces.push([base+ix[i],base+ix[i+1],base+ix[i+2],material]);
    }
    return prepare({points,faces,materials,normals,unit:'mm'});
  }

  function pulleyMesh() {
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

    return prepare({points,faces,materials:[[68,157,246,0,90]],unit:'OBJ units'});
  }

  function prepare(mesh) {
    const lo=[Infinity,Infinity,Infinity], hi=lo.map(()=>-Infinity);
    for (const p of mesh.points) for (let k=0;k<3;k++) {
      lo[k]=Math.min(lo[k],p[k]);
      hi[k]=Math.max(hi[k],p[k]);
    }
    mesh.mid=lo.map((v,i)=>(v+hi[i])/2);
    mesh.size=hi.map((v,i)=>v-lo[i]);
    mesh.screen=mesh.points.map(()=>new Float64Array(6));
    return mesh;
  }

  // Broad fill, a warm key and narrow reflections on polished surfaces.
  const clay=[208,192,174,0,255];
  function light(out,nx,ny,nz,material) {
    const metal=material[3]/255, gloss=1-material[4]/255;
    const key=Math.max(0,-.46*nx+.64*ny+.615*nz);
    const rim=Math.max(0,.93*nx+.32*ny-.17*nz);
    const intensity=.33+.74*key+.38*rim+metal*(.12+.22*Math.cos(nx*10+ny*4));
    const spec=Math.pow(Math.max(0,-.32*nx+.44*ny+.839*nz),32);
    const edge=Math.pow(Math.max(0,.81*nx+.38*ny+.445*nz),18);
    const shine=(spec+.6*edge)*(gloss+metal*.45)*210;
    for(let c=0;c<3;c++) out[c+3]=material[c]*intensity+shine;
  }

  // One reusable depth and colour buffer. A drawing sheet renders one tile
  // at a time. No canvas or image data is allocated in the turn loop.
  function renderer(ctx,w,h) {
    const pixels=ctx.createImageData(w,h), rgba=pixels.data;
    const depth=new Float32Array(w*h), ids=new Int32Array(w*h);
    const flat=new Float64Array(6);
    let faceNormals;
    function triangle(a,b,c,id,material,outline) {
      const u=b[0]-a[0], v=b[1]-a[1], s=c[0]-a[0], t=c[1]-a[1];
      const area=v*s-u*t;
      if (area < .00001) return;
      const dz=b[2]-a[2], ez=c[2]-a[2];
      if (material || outline) {
        const nx=t*dz-v*ez, ny=s*dz-u*ez;
        const inv=1/Math.sqrt(nx*nx+ny*ny+area*area);
        if (outline) {
          faceNormals[id*3]=nx*inv;
          faceNormals[id*3+1]=ny*inv;
          faceNormals[id*3+2]=area*inv;
        } else light(flat,nx*inv,ny*inv,area*inv,material);
      }
      const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))), x1=Math.min(w-1,Math.max(a[0],b[0],c[0]));
      const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1]))), y1=Math.min(h-1,Math.max(a[1],b[1],c[1]));
      const invArea=1/area;
      for(let y=y0;y<=y1;y++) {
        for(let x=x0;x<=x1;x++) {
          const m=(y-a[1])*s-(x-a[0])*t, n=(x-a[0])*v-(y-a[1])*u;
          if(m<-.0001 || n<-.0001 || m+n>area+.0001) continue;
          const index=y*w+x;
          const z=a[2]+(m*dz+n*ez)*invArea;
          if(z<=depth[index]) continue;
          depth[index]=z;
          if(outline) { ids[index]=id; continue; }
          const p=index*4;
          for(let channel=0;channel<3;channel++) {
            const k=channel+3;
            rgba[p+channel]=material?flat[k]:a[k]+(m*(b[k]-a[k])+n*(c[k]-a[k]))*invArea;
          }
          rgba[p+3]=255;
        }
      }
    }
    // Suppress coplanar triangle diagonals. Keep visible creases, silhouettes
    // and depth breaks, including where separate pieces overlap.
    function edge(i,j) {
      if(ids[i]===ids[j]) return false;
      if(Math.abs(depth[i]-depth[j])>4) return true;
      const a=ids[i]*3,b=ids[j]*3,n=faceNormals;
      return n[a]*n[b]+n[a+1]*n[b+1]+n[a+2]*n[b+2]<.93;
    }
    function lines(paper) {
      for(let i=0;i<ids.length;i++) {
        if(ids[i]<0) continue;
        const boundary=edge(i,i-1)||edge(i,i+1)||edge(i,i-w)||edge(i,i+w);
        const p=i*4;
        if(paper) {
          rgba[p]=boundary?169:16;
          rgba[p+1]=boundary?237:60;
          rgba[p+2]=boundary?255:98;
          rgba[p+3]=255;
        } else if (boundary) {
          rgba[p]=92;rgba[p+1]=243;rgba[p+2]=216;rgba[p+3]=255;
        }
      }
    }

    return function render(mesh,mode,yaw,pitch,scale,dx=0,dy=0) {
      const {points,normals,mid,screen,faces,materials}=mesh;
      const outline=mode==='Blueprint'||mode==='Wire';
      const cy=Math.cos(yaw), sy=Math.sin(yaw), cx=Math.cos(pitch), sx=Math.sin(pitch);
      let bottom=-Infinity,top=Infinity;
      for(let i=0;i<points.length;i++) {
        const point=points[i],p=screen[i];
        const x=point[0]-mid[0],y=point[1]-mid[1],z=point[2]-mid[2];
        const t=z*cy-x*sy;
        p[0]=w/2+scale*(x*cy+z*sy);
        p[1]=h/2-scale*(y*cx-t*sx);
        p[2]=scale*(y*sx+t*cx);
        top=Math.min(top,p[1]);
        bottom=Math.max(bottom,p[1]);
      }
      const offset=(h-top-bottom)/2;
      for (const p of screen) p[1]+=offset;
      depth.fill(-Infinity);
      rgba.fill(0);
      if(outline) {
        ids.fill(-1);
        if(!faceNormals || faceNormals.length<faces.length*3) faceNormals=new Float32Array(faces.length*3);
      }
      let lastVertex=-1;
      for(let i=0;i<faces.length;i++) {
        const f=faces[i],material=mode==='Clay'?clay:materials[f[3]||0];
        // Primitive vertices are contiguous. Light shared vertices just once.
        if(normals && !outline) {
          const last=Math.max(f[0],f[1],f[2]);
          while(lastVertex<last) {
            const n=normals[++lastVertex], t=n[2]*cy-n[0]*sy;
            light(screen[lastVertex],n[0]*cy+n[2]*sy,n[1]*cx-t*sx,n[1]*sx+t*cx,material);
          }
        }
        triangle(screen[f[0]],screen[f[1]],screen[f[2]],i,normals?null:material,outline);
      }
      if(outline) lines(mode==='Blueprint');
      ctx.putImageData(pixels,dx,dy);
    };
  }

  // Like the workbench, retain open edges and folds over roughly 20°.
  // Join duplicate positions where the GLB splits a sharp shading seam.
  function creases(mesh) {
    const points=mesh.points, vertices=new Map(), edges=new Map();
    const shared=points.map((p,i)=>{
      const key=p.join(',');
      if(!vertices.has(key)) vertices.set(key,i);
      return vertices.get(key);
    });
    for(const face of mesh.faces) {
      const a=points[face[0]], b=points[face[1]], c=points[face[2]];
      const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
      const u=c[0]-a[0],v=c[1]-a[1],w=c[2]-a[2];
      const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
      const len=Math.sqrt(nx*nx+ny*ny+nz*nz);
      if(!len) continue;
      for(let j=0;j<3;j++) {
        const i1=shared[face[j]],i2=shared[face[(j+1)%3]];
        const key=Math.min(i1,i2)*points.length+Math.max(i1,i2);
        const e=edges.get(key);
        if(e) e.keep=(e.x*nx+e.y*ny+e.z*nz)/len<.94;
        else edges.set(key,{i1,i2,x:nx/len,y:ny/len,z:nz/len,keep:true});
      }
    }
    return [...edges.values()].filter(e=>e.keep);
  }

  function wire(ctx,mesh) {
    mesh.edges??=creases(mesh);
    ctx.strokeStyle='#60edce77';
    ctx.lineWidth=1.2;
    ctx.beginPath();
    for(const e of mesh.edges) {
      const a=mesh.screen[e.i1],b=mesh.screen[e.i2];
      ctx.moveTo(a[0],a[1]);
      ctx.lineTo(b[0],b[1]);
    }
    ctx.stroke();
  }

  const cameras={Iso:[.6,.45],Front:[0,0],Top:[0,Math.PI/2],Right:[-Math.PI/2,0]};
  const tile=360;
  function sheet(ctx,render,mesh,mode) {
    const paper=mode==='Blueprint';
    const scale=(paper?226:270)/Math.max(...mesh.size);
    const [width,height,depth]=mesh.size.map(v=>v*scale);
    ctx.textAlign='center';
    ctx.font='600 26px system-ui';
    for(const [i,name] of ['Front','Right','Top','Iso'].entries()) {
      const x=(i%2)*tile,y=i>1?tile:0;
      render(mesh,mode,...cameras[name],scale,x,y);
      ctx.fillStyle='#eaf8ff';
      ctx.fillText(name,x+tile/2,y+33);
    }
    ctx.fillStyle='#7bbbdc77';
    ctx.fillRect(359,0,2,720);
    ctx.fillRect(0,359,720,2);
    if(!paper) return;

    function dimension(x,y,span,value,vertical=false) {
      ctx.save();
      ctx.translate(x,y);
      if(vertical) ctx.rotate(Math.PI/2);
      const end=span/2;
      ctx.strokeStyle=ctx.fillStyle='#ffe396';
      ctx.lineWidth=2;
      ctx.beginPath();
      ctx.moveTo(-end,0);
      ctx.lineTo(end,0);
      for(const side of [-1,1]) {
        ctx.moveTo(side*end,-14);
        ctx.lineTo(side*end,10);
        ctx.moveTo(side*(end-6),6);
        ctx.lineTo(side*(end+6),-6);
      }
      ctx.stroke();
      ctx.fillText(value,0,30);
      ctx.restore();
    }
    dimension(180,312,width,mesh.size[0]);
    dimension(540,312,depth,mesh.size[2]);
    dimension(52,180,height,mesh.size[1],true);
    ctx.fillText(mesh.unit,540,705);
  }

  function initialise(crown) {
    const canvas=get('model'), ctx=canvas.getContext('2d');
    if(!ctx) throw new Error('Canvas unavailable');
    const w=innerWidth<700?496:682,h=w/1.55;
    const single=renderer(ctx,w,h), multiple=renderer(ctx,tile,tile);
    const save=get('save'), spin=get('spin');
    let pulley, wide=false, mesh=crown, mode='Shaded', direction='';
    let [yaw,pitch]=[.6,.4], zoom=1, turning=!reduceMotion.matches;
    let visible=false, frame=0, last=0, drag=null, dirty=true;
    const isSheet=()=>mode==='4-View'||mode==='Blueprint';
    const rotating=()=>turning && !isSheet() && !reduceMotion.matches;
    const name=()=>mesh===crown?'Royal crown':'Pulley';
    function draw() {
      const width=isSheet()?tile*2:w;
      if(canvas.width!==width) {
        canvas.width=width;
        canvas.height=isSheet()?tile*2:h;
      }
      if(isSheet()) sheet(ctx,multiple,mesh,mode);
      else single(mesh,mode,yaw,pitch,h*.864*zoom/Math.max(...mesh.size));
      if(mode==='Wire') wire(ctx,mesh);
      dirty=false;
    }
    function tick(now) {
      frame=0;
      if(!visible || document.hidden || get('models').hidden) return;
      if(rotating() && now-last>=40) {
        yaw+=last?Math.min(100,now-last)*.00024:0;
        last=now;
        dirty=true;
      }
      if(dirty) draw();
      if(rotating()) frame=requestAnimationFrame(tick);
    }
    function schedule() {
      if(!visible || document.hidden || get('models').hidden) {
        cancelAnimationFrame(frame);
        frame=last=0;
      } else if(!frame && (dirty||rotating())) frame=requestAnimationFrame(tick);
    }
    function describe() {
      const degrees=v=>Math.round(v*180/Math.PI)%360;
      const detail=isSheet()?get('turn-help').textContent:
        (rotating()?'Turning. ':'Turn '+degrees(yaw)+'°, tilt '+degrees(pitch)+'°. ')+
        'Zoom '+Math.round(zoom*100)+'%.';
      get('angle').textContent=name()+' · '+mode+'. '+(wide && mesh===pulley?'Wide bore. ':'')+detail;
    }
    function press(group,value) {
      for(const b of get(group).querySelectorAll('button:not(#spin)')) {
        b.setAttribute('aria-pressed',b.textContent===value);
      }
    }
    function update() {
      const sheetMode=isSheet();
      get('filename').textContent=mesh===crown?'crown.sculta':'pulley.obj';
      get('proposal').hidden=save.hidden=mesh===crown;
      get('camera').hidden=sheetMode;
      spin.hidden=sheetMode || reduceMotion.matches;
      spin.textContent=rotating()?'Pause turn':'Start turn';
      press('modes',mode);
      press('directions',sheetMode||rotating()?'':direction);
      press('objects',name());
      canvas.dataset.mode=mode;
      canvas.tabIndex=sheetMode?-1:0;
      canvas.setAttribute('aria-label',name()+' · '+mode+'. '+(mesh===crown?
        'Crossed gold arches, pearls, rubies and sapphires over velvet.':'Six spokes, a centre hole and a grooved rim.'));
      const [x,y,z]=mesh.size;
      get('turn-help').textContent=sheetMode?
        'Front, right, top and angled views.'+(mode==='Blueprint'?
          ' Width '+x+', height '+y+', depth '+z+' '+mesh.unit+'.':''):
        'Drag to turn, or use the arrow keys. Zoom with + and −. Home resets the view.';
      describe();
      dirty=true;
      last=0;
      schedule();
    }
    function preset(view) {
      if(isSheet()) mode='Shaded';
      [yaw,pitch]=cameras[view];
      direction=view;
      zoom=1;
      turning=false;
    }
    get('modes').onclick=e=>{
      if(!e.target.matches('button')) return;
      mode=e.target.textContent;
      if(isSheet()) turning=false;
      update();
    };
    get('directions').onclick=e=>{
      if(!e.target.matches('button')) return;
      if(e.target===spin) {
        turning=!turning;
        direction='';
        if(turning && Math.abs(pitch)===Math.PI/2) pitch=.4;
      } else preset(e.target.textContent);
      update();
    };
    get('objects').onclick=e=>{
      if(!e.target.matches('button') || e.target.textContent===name()) return;
      mesh=mesh===crown?(pulley??=pulleyMesh()):crown;
      update();
    };
    const actions = {
      ArrowLeft:()=>yaw-=.25, ArrowRight:()=>yaw+=.25,
      ArrowUp:()=>pitch-=.25, ArrowDown:()=>pitch+=.25,
      '-':()=>zoom=Math.max(.55,zoom-.15), '+':()=>zoom=Math.min(2.5,zoom+.15),
      Home:()=>preset('Iso')
    };
    function adjust(key) {
      turning=false;
      if(key.startsWith('Arrow')) direction='';
      actions[key]();
      update();
    }
    get('camera').querySelectorAll('button').forEach((button,i)=>{
      button.onclick=()=>adjust(Object.keys(actions)[i]);
    });
    canvas.onkeydown=e=>{
      const key=e.key==='='?'+':e.key;
      if(isSheet()||e.ctrlKey||e.altKey||e.metaKey||!Object.hasOwn(actions,key)) return;
      e.preventDefault();
      adjust(key);
    };
    canvas.onpointerdown=e=>{
      if(isSheet()||!e.isPrimary||e.button!==0) return;
      canvas.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,x:e.clientX,y:e.clientY};
      turning=false;
      direction='';
      update();
    };
    canvas.onlostpointercapture=()=>{drag=null;describe()};
    canvas.onpointermove=e=>{
      if(drag?.id!==e.pointerId||isSheet()) return;
      yaw+=(e.clientX-drag.x)*.014;
      pitch+=(e.clientY-drag.y)*.014;
      drag.x=e.clientX;
      drag.y=e.clientY;
      dirty=true;
      schedule();
    };

    save.href='#';
    save.onclick=()=>{
      if(save.protocol==='blob:') return;
      const {points,faces}=pulley;
      save.href=URL.createObjectURL(new Blob([
        'o SmiaPulley\n',
        ...points.map(p=>'v '+p.map(x=>x.toFixed(6)).join(' ')+'\n'),
        ...faces.map(f=>'f '+f.map(x=>x+1).join(' ')+'\n')
      ],{type:'text/plain'}));
    };
    get('apply').onclick=event=>{
      wide=!wide;
      const factor=wide?1.45:1/1.45;
      for(const p of pulley.points) {
        if(Math.hypot(p[0],p[1])<.28) {
          p[0]*=factor;
          p[1]*=factor;
        }
      }
      if(save.protocol==='blob:') {
        URL.revokeObjectURL(save.href);
        save.href='#';
      }
      event.currentTarget.textContent=wide?'Undo change':'Try change';
      update();
    };
    reduceMotion.addEventListener('change',()=>{turning=false;update()});
    get('still').hidden=true;
    get('interactive').hidden=false;
    update();
    watchVisibility(canvas,onScreen=>{visible=onScreen;schedule()});
  }

  fetch('crown.bin').then(response=>{
    if(!response.ok) throw new Error('Model unavailable');
    return response.arrayBuffer();
  }).then(bytes=>initialise(crownMesh(bytes))).catch(()=>{
    get('load-state').textContent='The interactive preview could not load. Here’s the crown in Shaded view.';
  });
})();
