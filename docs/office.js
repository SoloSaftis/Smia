// Standalone adaptation of Smia's office.js. Tick time advances only in view.
(() => {
  'use strict';
  const scene = document.querySelector('.scene');
  const canvas = get('agents'), ctx = canvas.getContext('2d');
  const face = get('face').getContext('2d'), picker = get('agent');
  const ink = '#201d38';
  const colours = [
    ['#ff8756','#ffda94','#c34646'],
    ['#a983ff','#ecd2ff','#6744b6'],
    ['#49debf','#c5ffdc','#138687']
  ];
  const jobs = ['Checking photos', 'Writing tests', 'Fixing the menu', 'Sorting photos', 'Drawing icons', 'Building a game'];
  const team = [...picker.options].map((option,i) => {
    const label = document.createElement('span'), bubble = document.createElement('b');
    get('labels').append(label,bubble);
    label.textContent = option.text;
    const row = document.createElement('li');
    get('roster').append(row);
    return {name:option.text, i, label, bubble, row, desk:61+i*98};
  });
  let paused=false, visible=false, frame=0, last=0, time=0, particles=[];
  const selected = () => team[picker.selectedIndex];
  const still = () => paused || reduceMotion.matches;
  const spot = p => {
    if (p.mode==='quiet') return [308+p.i*29,97];
    if (p.mode==='idle') return [399+p.i*23,80];
    return [p.desk,84];
  };
  function say(p) {
    if (p.cheer>0) return 'Done!';
    if (p.mode==='waiting') return 'Need a hand!';
    if (p.mode==='quiet') return 'Quiet…';
    if (p.mode==='idle') return 'Coffee break';
    return jobs[p.job]+'…';
  }
  function report(p) {
    const activity = jobs[p.job].toLowerCase();
    const states = {
      working:activity+' at the desk.',
      waiting:'waiting for you. Task on hold · '+activity+'.',
      quiet:'quiet at the arcade. Task on hold · '+activity+'.',
      idle:'finished '+activity+'. Coffee on the sofa!'
    };
    return p.name+' · '+states[p.mode];
  }
  function update() {
    team.forEach(p=>{
      p.row.textContent=report(p);
      p.label.classList.toggle('selected', p===selected());
      p.bubble.textContent=say(p);
    });
    get('news').textContent = report(selected());
    if (face) {
      face.clearRect(0,0,32,32);
      head(face,16,17,selected(),0);
    }
    document.dispatchEvent(new Event('officechange'));
    if (visible) paint(0);
  }
  function reset() {
    time=0;
    particles=[];
    picker.selectedIndex=0;
    for (const p of team) {
      Object.assign(p,{job:p.i,mode:p.i===2?'waiting':'working',cheer:0,quietAt:p.i===1?22:Infinity});
      [p.x,p.y]=spot(p);
    }
    update();
  }
  function change(p,mode) {
    if (mode==='working' && ['working','idle'].includes(p.mode)) p.job=(p.job+3)%jobs.length;
    p.mode=mode;
    p.quietAt=mode==='working'?time+18:Infinity;
    p.cheer=mode==='idle' && !still()?1.45:0;
    if (p.cheer) {
      particles=particles.slice(-80);
      for (let k=0;k<40;k++) particles.push({
        x:p.x,y:p.y-18,vx:(Math.random()-.5)*130,vy:-60-Math.random()*90,
        c:'hsl('+Math.random()*360+' 98% 68%)',life:1.35
      });
    }
    update();
  }
  function rect(g,x,y,w,h,c) {
    g.fillStyle=c;
    g.fillRect(x,y,w,h);
  }
  function head(g,x,y,p,t) {
    const [body,shine,shade]=colours[p.i];
    const r=(a,b,w,h,c)=>rect(g,x+a,y+b,w,h,c);
    r(-1,-13,2,6,ink);
    r(-2,-15,4,4,ink);r(-1,-14,2,2,shine);
    r(-13,-3,26,7,ink);r(-12,-2,24,5,shade);
    r(-9,-9,18,18,ink);r(-11,-7,22,14,ink);
    r(-8,-8,16,16,body);r(-10,-6,20,12,body);
    r(-8,-8,15,1,shine);r(-9,-7,3,1,shine);
    r(-8,6,16,2,shade);r(-7,6,14,1,body);
    r(-7,-5,14,11,ink);r(-8,-4,16,9,ink);
    r(-6,-4,12,1,'#393653');
    for (const a of [-4,3]) {
      const blink=Math.sin(t*2.1+p.i*3)>.995;
      r(a,blink?1:-2,2,blink?1:5,shine);
      r(a-1,3,3,1,shade);
    }
    r(-1,2,2,1,shine);
  }
  function person(p,moving) {
    const x=Math.round(p.x), y=Math.round(p.y), t=time+p.i*2;
    const [body,shine,shade]=colours[p.i];
    const r=(a,b,w,h,c)=>rect(ctx,x+a,y+b,w,h,c);
    const step=moving?Math.round(Math.sin(t*17)*3):0;
    if (moving || p.mode==='quiet') r(-10,13,21,2,'#71394a');
    for (const side of [-1,1]) {
      const a=side*(4+step)-2;
      r(a,6,5,8,ink);r(a+1,10,3,3,body);
    }
    r(-8,-4,16,14,ink);r(-7,-3,14,11,shade);r(-6,-2,12,8,body);
    r(-3,1,6,4,ink);r(-2,2,3,2,shine);
    head(ctx,x,y-11-(moving?Math.abs(step):0),p,t);
    for (const side of [-1,1]) {
      const wave=side===-1 && !moving && p.mode==='waiting';
      const hand=wave?-16+Math.round(2*Math.sin(t*6)):side*10;
      const height=wave?-14:!moving && p.mode==='working'?3+Math.round(1.5*Math.sin(t*14+side)):4;
      if (wave) { r(-16,-2,8,3,ink);r(-17,-12,3,12,ink); }
      else r(hand-1,-2,3,8,ink);
      r(hand-3,height-3,7,7,ink);r(hand-2,height-2,5,5,body);
      r(hand-2,height-2,4,1,shine);
      if (wave) r(hand-2,height-5,2,4,shine);
    }
    if (!moving && p.mode==='idle') {
      r(7,0,8,7,ink);r(8,1,6,5,'#fff7d9');r(9,1,4,2,'#9c4a37');
      r(11,-4-Math.floor(t*5)%3,1,3,'#fffad5');
    }
    if (!moving && p.mode==='quiet') {
      r(-9,1,18,6,ink);r(-6,3,4,1,'white');r(-5,2,1,3,'white');r(4,3,2,2,body);
    }
  }
  function deskAt(p,on) {
    const r=(a,b,w,h,c)=>rect(ctx,p.desk+a,b,w,h,c);
    for (const a of [-20,30]) {r(a,95,6,15,ink);r(a+1,96,3,12,'#94484a')}
    r(-21,95,57,9,ink);r(-19,96,53,6,'#884043');r(-18,98,51,1,'#bb6150');
    r(-23,90,61,7,ink);r(-22,91,59,4,'#bf6442');r(-22,91,59,2,'#ffbe6b');
    r(-11,88,23,3,ink);r(-10,89,20,1,'#988999');
    r(20,82,5,8,ink);r(16,89,14,2,ink);r(11,66,24,20,ink);
    r(12,67,22,18,'#56506a');r(13,68,20,15,'#15263b');r(31,84,2,1,'#7bffcd');
    if (on) for(let k=0;k<5;k++) {
      const n=Math.floor(time*4);
      r(15+k%2*2,70+k*2,4+((k*4+n)%10),1,['#78e3d5','#ffd479','#f294c2'][k%3]);
    }
    r(-20,82,8,8,ink);r(-19,83,6,6,'#ffdfaa');r(-19,83,6,2,'#8e4552');
    r(-22,84,3,4,'#ffdfaa');
  }
  function paint(dt) {
    if (!ctx) return;
    ctx.clearRect(0,0,480,138);
    const walkers=[];
    for (const p of team) {
      const [tx,ty]=spot(p),dx=tx-p.x,dy=ty-p.y,d=Math.hypot(dx,dy);
      const travel=still()?d:p.cheer>0?0:dt*160;
      if (d>0) { p.x+=dx/d*Math.min(d,travel); p.y+=dy/d*Math.min(d,travel); }
      const moving=d>travel+.01;
      const seated=!moving && ['working','waiting'].includes(p.mode);
      if (seated) person(p,false);
      else walkers.push({p,moving});
      deskAt(p,seated);
      const x=Math.round(p.x), y=Math.round(p.y);
      p.label.style.left=p.bubble.style.left=x/4.8+'%';
      p.label.style.top=(seated?122:y+23)/1.38+'%';
      p.bubble.style.top=(y-40)/1.38+'%';
      p.bubble.hidden=(moving && !p.cheer) || (!seated && p!==selected() && !p.cheer);
      if (p===selected()) scene.style.setProperty('--camera',Math.max(-57,Math.min(0,50-x*1.57/4.8))+'%');
    }
    for (const {p,moving} of walkers) person(p,moving);
    rect(ctx,332+Math.floor(7+Math.sin(time*4)*7),56,5,2,'#ffeca9');
    // Sleeping ginger cat on the rug
    const cat=(x,y,w,h,c)=>rect(ctx,418+x,113+y,w,h,c);
    cat(-9,4,22,2,'#702d42');cat(-8,-3,15,8,ink);cat(-6,-5,11,10,ink);
    cat(-7,-2,14,6,'#ed843b');cat(-5,-4,9,6,'#ffa243');
    for(let x=-4;x<=0;x+=3) cat(x,-4,1,4,'#c55b3c');
    cat(2,-5,10,9,ink);cat(2,-7,2,3,ink);cat(10,-7,2,3,ink);cat(3,-4,8,7,'#ffb352');
    cat(4,0,2,1,ink);cat(8,0,2,1,ink);cat(6,2,2,1,'#fff0b8');
    cat(-12,1,8,3,'#ffb352');cat(-13,Math.round(Math.sin(time*3)),2,3,'#ffebc1');
    particles=particles.filter(c=>(c.life-=dt)>0);
    for (const c of particles) {
      c.vy+=250*dt;c.x+=c.vx*dt;c.y+=c.vy*dt;
      rect(ctx,Math.round(c.x),Math.round(c.y),2,3,c.c);
    }
  }
  function tick(now) {
    if (!visible || document.hidden || still()) return;
    frame=requestAnimationFrame(tick);
    if (now-last<32) return;
    const dt=last?Math.min(.1,(now-last)/1000):0;
    last=now;time+=dt;
    for (const p of team) {
      if (time>=p.quietAt) change(p,'quiet');
      if (p.cheer>0 && (p.cheer-=dt)<=0) p.bubble.textContent=say(p);
    }
    paint(dt);
  }
  function sync() {
    cancelAnimationFrame(frame);
    last=0;
    if (still()) {
      particles=[];
      for (const p of team) p.cheer=0;
      update();
    } else if (ctx && visible && !document.hidden) {
      paint(0);
      frame=requestAnimationFrame(tick);
    }
    const button=get('pause-room');
    button.hidden=reduceMotion.matches || !ctx;
    button.title=paused?'Resume office animation':'Pause office animation';
    button.setAttribute('aria-label',button.title);
    button.querySelector('use').setAttribute('href',paused?'#play':'#pause');
  }
  get('pause-room').onclick=()=>{paused=!paused;sync()};
  get('reset-room').onclick=reset;
  get('reset-room').title='Reset office';
  for (const [id,mode] of Object.entries({assign:'working',ask:'waiting',idle:'quiet',finish:'idle'})) {
    get(id).onclick=()=>change(selected(),mode);
  }
  picker.onchange=update;
  const at=e=>{
    const r=canvas.getBoundingClientRect();
    const x=480*(e.clientX-r.left)/r.width,y=138*(e.clientY-r.top)/r.height;
    return team.find(p=>Math.abs(p.x-x)<18 && p.y-29<y && p.y+45>y);
  };
  canvas.onpointermove=e=>canvas.style.cursor=at(e)?'pointer':'';
  canvas.onclick=e=>{
    const p=at(e);
    if(p){picker.selectedIndex=p.i;update()}
  };
  get('office-tools').hidden=get('motion').hidden=false;
  reset();
  reduceMotion.addEventListener('change',sync);
  watchVisibility(scene, onScreen=>{
    visible=onScreen;
    sync();
  });
})();
