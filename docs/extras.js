(() => {
  'use strict';
  // One keypress per move. There is no deadline to hear or read a bearing.
  const route=[0,5,3,6,1];
  let boat, caught, moves;
  function showGame() {
    const done=caught===route.length;
    const offset=route[caught]-boat;
    const bearing=done?'All aboard! Restart to play again.':
      'Star '+Math.abs(offset)+' '+(offset<0?'left':'right')+'.';
    get('score').textContent=caught+' of 5 caught · '+moves+(moves===1?' move. ':' moves. ')+bearing;
    get('boat').style.left=(8+boat*14)+'%';
    get('star').hidden=done;
    if (!done) get('star').style.left=(8+route[caught]*14)+'%';
    get('left').setAttribute('aria-disabled',done || boat===0);
    get('right').setAttribute('aria-disabled',done || boat===6);
  }
  function restart() {
    boat=3;
    moves=caught=0;
    showGame();
  }
  function move(delta) {
    if (caught===route.length || boat+delta<0 || boat+delta>6) return;
    moves++;
    boat+=delta;
    if (boat===route[caught]) caught++;
    showGame();
  }
  get('helm').onkeydown=e=>{
    if (!e.altKey && !e.metaKey && !e.ctrlKey && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();
      move(e.key==='ArrowLeft'?-1:1);
    }
  };
  get('left').onclick=()=>move(-1);
  get('right').onclick=()=>move(1);
  get('again').onclick=restart;
  get('helm').hidden=false;
  restart();

  // This panel reads the same examples a visitor just changed.
  const history=get('history'), input=get('line'), feed=get('feed');
  const work=()=>[...get('roster').children].map(row=>row.textContent).join('\n');
  const board=()=>get('phase').textContent+' · '+get('log').textContent;
  const entries=[board()];
  const views=[...document.querySelectorAll('#views button[aria-pressed]')];
  let view=0;
  function switchTo(index) {
    view=index;
    views.forEach((button,i)=>button.setAttribute('aria-pressed',i===index));
    get('shell').hidden=index!==0;
    feed.hidden=index===0;
    if (index===1) feed.textContent=work();
    if (index===2) feed.textContent='No problems in this sample project.';
    if (index===3) feed.textContent=entries.join('\n\n');
  }
  views.forEach((button,index)=>button.onclick=()=>switchTo(index));
  function refreshFeed() {
    if (view===1 && !get('panel').hidden) feed.textContent=work();
  }
  document.addEventListener('officechange',refreshFeed);
  document.addEventListener('demochange',refreshFeed);
  get('advance').addEventListener('click',event=>{
    if (!event.target.closest('button')) return;
    entries.unshift(board());
    entries.length=Math.min(entries.length,12);
    if (view===3) switchTo(view);
  });
  function write(text) {
    const line=document.createElement('div');
    line.textContent=text;
    history.append(line);
    if (history.childElementCount>40) history.firstElementChild.remove();
    history.scrollTop=history.scrollHeight;
  }
  const commands=new Map([
    ['help',()=> 'agents   Office updates\nboard    Latest import task\nls       List sample folders\nclear    Clear the screen'],
    ['ls',()=> 'photos/   tests/'],
    ['agents',work],
    ['board',board]
  ]);
  function run(line) {
    switchTo(0);
    const key=line.trim().toLowerCase();
    if (key==='clear') {
      history.replaceChildren();
      write('Screen cleared.');
    } else {
      const answer=commands.get(key);
      write('$ '+line+'\n'+(answer?answer():'Unknown command. Try help.'));
    }
  }
  get('prompt').onsubmit=event=>{
    event.preventDefault();
    run(input.value);
    input.value='';
    input.focus();
  };
  get('shortcuts').onclick=e=>{
    if (e.target.matches('button')) run(e.target.textContent);
  };
  get('shortcuts').hidden=get('views').hidden=false;
  run('help');
})();
