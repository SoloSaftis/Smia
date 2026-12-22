'use strict';
const get = id => document.getElementById(id);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const systemTheme = matchMedia('(prefers-color-scheme: light)');
const theme = get('theme');
function themeLabel() {
  const light = getComputedStyle(document.documentElement).colorScheme === 'light';
  theme.setAttribute('aria-label', 'Switch to ' + (light ? 'dark' : 'light') + ' mode');
  theme.querySelector('use').setAttribute('href', light ? '#moon' : '#sun');
  return light;
}
themeLabel();
theme.hidden = false;
systemTheme.addEventListener('change', themeLabel);
theme.onclick = () => {
  document.documentElement.className = themeLabel() ? 'dark' : 'light';
  themeLabel();
};
get('watch').onclick = () => {
  const video = get('movie');
  video.focus({preventScroll:true});
  video.play().catch(() => {}); // Native controls remain available.
};

// The three links also work as ordinary anchors without JavaScript.
const links = [...document.querySelectorAll('.choices a')];
function selectPanel(selected) {
  for (const link of links) {
    const panel = get(link.hash.slice(1));
    panel.hidden = link !== selected;
    if (panel.hidden) link.removeAttribute('aria-current');
    else link.setAttribute('aria-current','true');
  }
}
function readHash() {
  const link = links.find(a => a.hash === location.hash);
  if (link) {
    selectPanel(link);
    get('playground').scrollIntoView();
  }
}
selectPanel(links[0]);
readHash();
window.addEventListener('hashchange',readHash);
for (const link of links) {
  link.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    selectPanel(link);
    history.replaceState(null,'',link.hash);
    get('playground').scrollIntoView({behavior:reduceMotion.matches?'instant':'smooth'});
  };
}

// Weights per person in grams. Prices per pack in integer øre.
// The examples are fixed locally. No model or shop service is contacted.
const groceries = [
  ['Tomatoes',350,2490,'tomato'], ['Carrots',500,1890,'carrot'],
  ['Spinach',150,2290,'leaf'], ['Pasta',500,2450,'pasta'],
  ['Potatoes',500,1690,'potato'], ['Cooked beans',240,1450,'beans']
];
const dinners = [
  ['Tomato pasta', [150,0,50,100,0,0,50], 'Boil the pasta. Simmer the chopped tomatoes, wilt the spinach in the sauce and toss with the pasta.'],
  ['Stuffed jackets', [100,0,0,0,250,120,0], 'Bake the potatoes until soft. Simmer the diced tomatoes with the beans and spoon into the split potatoes.'],
  ['Carrot and spinach soup', [0,200,100,0,125,0,50], 'Simmer diced carrots and potatoes in water until tender. Stir in spinach, then blend.'],
  ['Bean ragù', [200,100,0,100,0,120,0], 'Soften grated carrot in oil. Simmer with chopped tomatoes and beans until thick. Spoon over cooked pasta.'],
  ['Crispy potato salad', [100,0,50,0,250,0,50], 'Roast potato wedges until crisp. Toss with sliced tomatoes and spinach.'],
  ['Carrot fritters', [0,200,0,0,125,120,0], 'Grate the carrots and potato, squeeze dry and mix with mashed beans. Shape into patties and fry in oil until cooked through.'],
  ['Garden pasta soup', [150,0,100,50,0,0,50], 'Simmer chopped tomatoes with water. Add pasta, cook until tender, then stir in the spinach.']
];
const money = ore => (ore/100).toFixed(2);
function showList(list) {
  get('shopping').hidden = !list;
  get('recipes').hidden = list;
  get('list-button').setAttribute('aria-pressed',list);
  get('recipes-button').setAttribute('aria-pressed',!list);
}
get('list-button').onclick = () => showList(true);
get('recipes-button').onclick = () => showList(false);
function updateTotal() {
  let remaining = 0;
  for (const input of get('items').querySelectorAll('input')) {
    if (!input.checked) remaining += Number(input.value);
  }
  get('total').value = money(remaining) + ' NOK';
}
get('items').onchange = updateTotal;
function renderPlan(count, people, vegan) {
  const products = groceries.concat([vegan ? ['Smoked tofu',200,3490,'tofu'] : ['Feta',200,2990,'feta']]);
  const grams = products.map(() => 0);
  const recipes = get('recipes');
  get('plan-title').textContent = (form.hasAttribute('aria-busy') ? 'Ready · ' : '') + count + (vegan ? ' vegan' : ' vegetarian') + ' dinners for ' + people;
  recipes.replaceChildren();
  dinners.slice(0,count).forEach(([title, amounts, method], i) => {
    const ingredients = [];
    amounts.forEach((amount,j) => {
      if (!amount) return;
      grams[j] += amount * people;
      ingredients.push(amount * people + ' g ' + products[j][0].toLowerCase());
    });
    if (amounts[6]) method += vegan ? ' Top with fried cubes of smoked tofu.' : ' Crumble feta on top.';
    const recipe = document.createElement('details');
    recipe.innerHTML = '<summary>' + ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i] + ' · ' + title +
      '</summary><p>For ' + people + ' · ' + ingredients.join(', ') + '.</p><p>' + method + '</p>';
    recipes.append(recipe);
  });
  const items = get('items');
  items.replaceChildren();
  products.forEach(([name,size,price,image],i) => {
    const packs = Math.ceil(grams[i]/size);
    if (!packs) return;
    const row = document.createElement('label');
    row.className = 'row';
    row.innerHTML = '<input type="checkbox" value="'+ packs*price +'"><img alt="" width="30" height="30" src="'+ image +'.png">'+
      '<span>'+name+'<small>'+packs+' × '+size+' g</small></span><b>'+money(packs*price)+'</b>';
    items.append(row);
  });
  updateTotal();
  showList(true);
  get('result').hidden = false;
  get('running').hidden = true;
  get('status').textContent = count+' dinners for '+people+'. Shopping list and recipes ready.';
}
const form = get('planner');
function preferences() {
  return [+get('days').value, +get('people').value, get('menu').value === 'Vegan'];
}
renderPlan(...preferences());
form.hidden = false;
get('sample').hidden = true;
form.onsubmit = async event => {
  event.preventDefault();
  if (form.hasAttribute('aria-busy')) return;
  const [count,people,vegan] = preferences();
  const stages = [
    'Plan '+ count +' '+ (vegan?'vegan':'vegetarian') +' dinners for '+people,
    'Share ingredients across meals',
    'Match packs to sample shop prices',
    'Write the shopping list and recipes'
  ];
  form.setAttribute('aria-busy','true');
  form.querySelector('button').setAttribute('aria-disabled','true');
  for (const select of form.querySelectorAll('select')) select.disabled = true;
  get('result').hidden = true;
  const run = get('running');
  run.hidden = false;
  const log = run.querySelector('ol');
  log.replaceChildren();
  if (!get('meals').hidden && run.getBoundingClientRect().bottom > innerHeight) {
    run.scrollIntoView({block:'nearest', behavior:reduceMotion.matches?'instant':'smooth'});
  }
  for (const stage of stages) {
    const li = document.createElement('li');
    li.textContent = stage;
    li.className = 'current';
    log.append(li);
    get('status').textContent = stage;
    if (!reduceMotion.matches) await new Promise(resolve => setTimeout(resolve,590));
    li.className = '';
    li.textContent += ' ✓';
  }
  renderPlan(count,people,vegan);
  form.removeAttribute('aria-busy');
  form.querySelector('button').removeAttribute('aria-disabled');
  for (const select of form.querySelectorAll('select')) select.disabled = false;
};

const states = [
  ['To do','The coordinator suggests tackling duplicate photos before the release.','Claim task'],
  ['Claimed','An agent claims the import task. The board now shows it in progress.','Log progress'],
  ['In progress','The agent has added a check for existing photos and is testing a second import.','Attach proof'],
  ['Proof attached','The test imported one photo twice. The library contains one copy.','Mark done'],
  ['Done','Import is complete. The coordinator checks the test result and finds it meets the requirement.','Play again']
];
let step = 0;
function task(n) {
  step = n;
  const [phase,log,next] = states[n];
  get('phase').textContent = phase;
  get('log').textContent = log;
  get('import').firstElementChild.textContent = n===4 ? ' complete' : n ? ' in progress' : ' waiting';
  get('import').className = n === 4 ? 'filled' : n ? 'active' : '';
  get('advance').querySelector('span').textContent = next;
}
get('advance').hidden = false;
get('advance').firstElementChild.onclick = () => task((step+1)%states.length);
get('advance').lastElementChild.onclick = () => task(0);
task(0);

// The job preview only uses text nodes and lives until the page is closed.
const designer = get('designer');
function previewJob() {
  designer.querySelector('h3').textContent = get('job').value.trim() || 'Untitled job';
  designer.querySelector('.card p:last-of-type').textContent = get('instructions').value.trim() || 'Add instructions above.';
  designer.querySelector('strong').textContent = get('repeat').value;
}
designer.oninput = previewJob;
previewJob();
designer.hidden = false;
