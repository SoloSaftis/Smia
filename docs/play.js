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
// A hidden demo or background tab must also stop work between observer callbacks.
function watchVisibility(element, change, margin = 0) {
  function check() {
    if (document.hidden || !element.getClientRects().length) return change(false);
    const r = element.getBoundingClientRect();
    change(r.bottom > -margin && r.top < innerHeight + margin &&
           r.left < innerWidth && r.right > 0 && r.width > 0 && r.height > 0);
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(check, {rootMargin: margin+'px', threshold:[0,0.00001]}).observe(element);
  } else {
    window.addEventListener('scroll',check,{passive:true});
    window.addEventListener('resize',check);
  }
  document.addEventListener('visibilitychange',check);
  document.addEventListener('demochange',check);
  window.addEventListener('pageshow',check);
  window.addEventListener('pagehide',()=>change(false));
  check();
  return check;
}
const movie = get('movie');
const checkMovie = watchVisibility(movie, visible => {
  if (!visible && !movie.paused) movie.pause();
});
movie.addEventListener('play',checkMovie);
get('watch').onclick = () => {
  movie.scrollIntoView({block:'center'});
  movie.focus({preventScroll:true});
  movie.play().catch(() => {}); // Native controls remain available.
};

// The links also work as ordinary anchors without JavaScript.
const links = [...document.querySelectorAll('.choices a')];
function selectPanel(selected) {
  for (const link of links) {
    const panel = get(link.hash.slice(1));
    panel.hidden = link !== selected;
    if (panel.hidden) link.removeAttribute('aria-current');
    else link.setAttribute('aria-current','true');
  }
  document.dispatchEvent(new Event('demochange'));
}
function readHash() {
  const link = links.find(a => a.hash === location.hash);
  if (link) {
    selectPanel(link);
    document.querySelector('.choices').scrollIntoView();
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
    if (link.getBoundingClientRect().bottom > innerHeight - 140) {
      document.querySelector('.choices').scrollIntoView();
    }
  };
}

let requested = false;
// Watch the frame, not the lazy picture: the picture has no height until it has loaded.
watchVisibility(get('still').parentElement, near => {
  if (!near || requested) return;
  requested = true;
  get('load-state').textContent = 'Loading the interactive crown…';
  const script = document.createElement('script');
  script.src = 'viewer.js';
  script.onerror = () => get('load-state').textContent = 'The interactive preview could not load.';
  document.head.append(script);
}, 240);

// Weights per person in grams. Prices per pack in integer øre.
// The examples are fixed locally. No model or shop service is contacted.
const groceries = {
  chicken: ['Frozen chicken pieces', 400, 6890],
  beef: ['Minced beef', 400, 6490],
  salmon: ['Salmon fillets', 300, 7490],
  cod: ['Cod fillets', 300, 5990],
  tomato: ['Tomatoes', 350, 2490],
  carrot: ['Carrots', 500, 1890],
  leaf: ['Spinach', 150, 2290],
  pasta: ['Pasta', 500, 2450],
  potato: ['Potatoes', 500, 1690],
  beans: ['Cooked beans', 240, 1450],
  feta: ['Feta', 200, 2990],
  tofu: ['Smoked tofu', 200, 3490]
};
const menus = {
  Everything: [
    ['Chicken traybake', {chicken:150, potato:200, carrot:100},
      'Cut the potatoes and carrots into wedges. Toss in oil and roast until golden with the chicken. Cook the chicken through.'],
    ['Salmon and spinach pasta', {salmon:150, pasta:90, leaf:75},
      'Boil the pasta. Pan-fry the salmon until cooked through, flake it and fold into the pasta with wilted spinach and a splash of pasta water.'],
    ['Beef ragù', {beef:120, tomato:175, carrot:75, pasta:100},
      'Brown the mince in a pan. Add grated carrot and chopped tomatoes. Simmer until the beef is cooked through and the sauce thickens. Toss with cooked pasta.'],
    ['Cottage pie', {beef:80, beans:60, carrot:75, potato:250},
      'Soften diced carrot with the mince and cook through. Stir in the beans with a splash of water. Top with mashed potatoes and grill until golden.'],
    ['Cod in tomato parcels', {cod:150, tomato:175, potato:150},
      'Wrap the cod and sliced tomatoes in baking paper. Bake until the cod flakes easily and serve with boiled potatoes.'],
    ['Chicken and bean soup', {chicken:50, beans:120, leaf:50, pasta:60},
      'Simmer diced chicken in water with the pasta until both are cooked through. Stir in the beans and spinach and heat through.'],
    ['Crispy potato cakes', {potato:150, beans:60, leaf:25, tomato:100},
      'Mash boiled potatoes with the beans and chopped spinach. Shape into cakes and fry in a little oil until crisp. Serve with sliced tomatoes.']
  ],
  Fish: [
    ['Salmon with crushed potatoes', {salmon:150, potato:200, leaf:75},
      'Boil the potatoes, crush with a fork and fold in wilted spinach. Pan-fry the salmon until cooked through and serve on top.'],
    ['Cod and tomato stew', {cod:150, tomato:175, beans:120},
      'Simmer chopped tomatoes and beans with a little water. Nestle chunks of cod in the sauce and cook until they flake easily.'],
    ['Salmon fishcakes', {salmon:100, potato:150, carrot:100},
      'Flake cooked salmon into mashed potato. Shape into cakes, fry until crisp and serve with grated carrot.'],
    ['Spinach pasta with cod', {cod:100, pasta:100, leaf:75, tomato:100},
      'Simmer diced tomatoes with the cod until the fish flakes. Wilt the spinach in the sauce and spoon over boiled pasta.'],
    ['Carrot and salmon soup', {salmon:100, carrot:150, potato:100},
      'Simmer diced carrots and potatoes in water until soft. Blend, add diced salmon and simmer until cooked through.'],
    ['Grilled cod and wedges', {cod:150, potato:200, tomato:100},
      'Roast potato wedges in oil. Grill the cod with halved tomatoes until the fish flakes easily. Serve with the wedges.'],
    ['Warm salmon and bean salad', {salmon:100, beans:120, leaf:50, tomato:75},
      'Bake the salmon until cooked through. Warm the beans in a pan with chopped tomatoes. Toss with spinach and flakes of salmon.']
  ],
  Vegetarian: [
    ['Baked feta pasta', {tomato:175, feta:75, pasta:100},
      'Roast the tomatoes with the feta in a little oil. Crush together with a fork and stir through freshly boiled pasta.'],
    ['Stuffed jackets', {potato:250, beans:120, leaf:50, feta:25},
      'Bake the potatoes until soft. Warm the beans with the spinach and spoon into the split potatoes. Crumble the feta on top.'],
    ['Carrot and spinach soup', {carrot:200, potato:125, leaf:75},
      'Simmer diced carrots and potatoes in water until tender. Stir in the spinach, then blend.'],
    ['Bean ragù', {tomato:175, carrot:100, beans:120, pasta:90},
      'Soften grated carrot in oil. Simmer with chopped tomatoes and beans until thick. Spoon over cooked pasta.'],
    ['Crispy potato salad', {potato:200, tomato:100, leaf:50, feta:50},
      'Roast potato wedges until crisp. Toss with sliced tomatoes, spinach and crumbled feta.'],
    ['Carrot fritters', {carrot:200, potato:125, beans:120},
      'Grate the carrots and potato, squeeze dry and mix with mashed beans. Shape into patties and fry in oil until cooked through.'],
    ['Spinach and feta pasta bake', {pasta:100, feta:50, leaf:50, tomato:150},
      'Mix cooked pasta with wilted spinach and chopped tomatoes. Scatter over the feta and bake until golden.']
  ],
  Vegan: [
    ['Smoked tofu hash', {tofu:100, potato:200, leaf:50},
      'Fry diced boiled potatoes and cubes of tofu until crisp. Fold in the spinach and let it wilt.'],
    ['Carrot and bean patties', {carrot:150, beans:120, tomato:100},
      'Squeeze grated carrot dry and mix with mashed beans. Shape into patties and fry in oil. Serve with sliced tomatoes.'],
    ['Tomato and spinach pasta', {tomato:150, leaf:50, pasta:100},
      'Boil the pasta. Simmer chopped tomatoes, wilt the spinach in the sauce and toss with the pasta.'],
    ['Tofu and carrot ribbons', {tofu:100, carrot:150, pasta:75},
      'Peel the carrots into ribbons and stir-fry with strips of tofu. Add drained, cooked pasta with a little of its cooking water.'],
    ['Bean and potato stew', {beans:120, potato:200, tomato:100},
      'Simmer cubed potatoes and chopped tomatoes in water until tender. Stir in the beans and heat through.'],
    ['Roast roots with tofu', {carrot:200, potato:100, tofu:100, leaf:50},
      'Roast chunks of carrot and potato with torn tofu in a little oil until golden. Serve on a bed of spinach.'],
    ['Garden pasta soup', {tomato:175, beans:120, pasta:75, leaf:75},
      'Simmer chopped tomatoes with water. Add pasta, cook until tender, then stir in the beans and spinach and heat through.']
  ]
};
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
function renderPlan(count, people, menu) {
  const grams = {};
  const recipes = get('recipes');
  get('plan-title').textContent = menu + ' · ' + count + ' dinners for ' + people;
  recipes.replaceChildren();
  menus[menu].slice(0,count).forEach(([title, amounts, method], i) => {
    const ingredients = [];
    for (const [key, amount] of Object.entries(amounts)) {
      grams[key] = (grams[key] || 0) + amount * people;
      ingredients.push(amount * people + ' g ' + groceries[key][0].toLowerCase());
    }
    const recipe = document.createElement('details');
    const day = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i];
    const icon = Object.keys(amounts)[0];
    recipe.innerHTML = '<summary><img alt="" width="24" height="24" src="'+icon+'.png">' +
      day + ' · ' + title + '</summary><p>For ' + people + ' · ' + ingredients.join(', ') +
      '.</p><p>' + method + '</p>';
    recipes.append(recipe);
  });
  const items = get('items');
  items.replaceChildren();
  for (const [key, used] of Object.entries(grams)) {
    const [name,size,price] = groceries[key];
    const packs = Math.ceil(used / size);
    const left = packs * size - used;
    const row = document.createElement('label');
    row.className = 'row';
    row.innerHTML = '<input type="checkbox" value="'+ packs*price +'"><img alt="" width="30" height="30" src="'+ key +'.png">'+
      '<span>'+name+'<small>'+packs+' × '+size+' g · '+ (left ? left+' g left' : 'all used') +'</small></span>'+
      '<b>'+money(packs*price)+'<span class="sr"> NOK</span></b>';
    items.append(row);
  }
  updateTotal();
  get('plan-cost').textContent = get('total').value;
  get('result').hidden = false;
  get('status').textContent = get('plan-title').textContent + '. Sample total ' + get('total').value;
}
const form = get('planner');
function preferences() {
  return [+get('days').value, +get('people').value, get('menu').value];
}
form.onchange = () => renderPlan(...preferences());
renderPlan(...preferences());
form.hidden = false;
get('sample').hidden = true;
form.onsubmit = event => {
  event.preventDefault();
  showList(true);
  get('list-button').focus({preventScroll:true});
  get('result').scrollIntoView({block:'nearest'});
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
