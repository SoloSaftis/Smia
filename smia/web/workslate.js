// A template describes a job. The owner chooses the actual folder or mailbox only when adding it.
(function () {
  const { $, el, button, get, post, helpers } = window.smia, box = $('view-workslate');
  const { WHEN, DAYS, CLOCK } = helpers;
  const blank = { name: '', promise: '', job: '', steps: [], questions: [], reach: 'none',
    when: 'hand', at: '08:00', weekday: 1, size: 'small', output: 'talk' };
  const fields = t => Object.fromEntries(Object.keys(blank).map(k => [k, t[k]]));
  const line = text => el('p', 'muted', text);
  const buttons = (...items) => { const bar = el('div', 'btns'); bar.append(...items); return bar; };
  const field = (title, control) => {
    const label = el('label', 'f');
    label.append(el('b', null, title), control);
    return label;
  };
  let data, assistants, editing = false, pending = false;
  const status = el('p');
  status.setAttribute('role', 'status');
  function message(text, error = false) {
    status.className = error ? 'err' : 'muted';
    status.textContent = text;
    if (text) status.scrollIntoView({ block: 'nearest' });
  }
  async function attempt(fn) {
    if (pending) return;
    pending = true;
    try { await fn(); }
    catch (e) { message(e.message, true); }
    finally { pending = false; }
  }
  async function change(body) {
    data = await post('/api/workslate', body);
    return data.templates.find(t => t.id === data.id);
  }
  function download(t) {
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(fields(t), null, 2)], { type: 'application/json' }));
    link.download = 'workslate.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function library(focus) {
    editing = false;
    const page = el('div', 'narrow wide'), file = el('input');
    file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
    file.addEventListener('change', () => attempt(async () => {
      const chosen = file.files[0];
      file.value = '';
      if (!chosen) return;
      if (!/\.json$/i.test(chosen.name) || chosen.size > 128000) throw new Error('Choose a Work slate .json file up to 128 KB.');
      let template;
      try { template = JSON.parse(await chosen.text()); }
      catch { throw new Error('This file is not valid JSON.'); }
      const added = await change({ action: 'import', template });
      editor(added);
      message('Imported. Read the instructions and check access before you use this job.');
    }));
    const fresh = button('New job', () => editor(), 'main');
    fresh.id = 'design-new';
    page.append(el('h1', null, 'Work slate'), line('Design a job once and add it to any assistant. Each job keeps its own answers.'),
      buttons(fresh, button('Import', () => file.click()), file), status);
    for (const yours of [true, false]) {
      const grid = el('div', 'cards');
      page.append(el('h2', null, yours ? 'Yours' : 'Built in'), grid);
      for (const t of data.templates.filter(t => Boolean(t.yours) === yours)) {
        const card = el('section', 'card'), open = button(yours ? 'Open' : 'Make a copy to change', () => editor(t));
        open.id = 'design-' + t.id;
        const actions = buttons(open);
        if (yours) {
          const remove = button('Delete', () => {
            const cancel = button('Cancel', () => { confirm.replaceWith(actions); remove.focus(); });
            const confirm = buttons(el('b', null, 'Delete this template? Existing jobs will stay.'), cancel,
              button('Delete template', () => attempt(async () => {
                await change({ action: 'remove', id: t.id, was: t.stamp });
                library('new'); message('Template deleted.');
              })));
            actions.replaceWith(confirm);
            cancel.focus();
          });
          actions.append(button('Rename', () => editor(t)), button('Copy', () => editor(t, true)),
            button('Export', () => download(t)), remove);
        }
        card.append(el('span', 'tag' + (yours ? ' good' : ''), yours ? 'Yours' : 'Built in'),
          el('b', null, t.name), line(t.promise), actions);
        grid.append(card);
      }
      if (!grid.children.length) grid.append(line('Choose New job or make a copy below.'));
    }
    box.replaceChildren(page); box.scrollTop = 0; message('');
    if (focus) $('design-' + focus)?.focus();
  }

  function editor(source, copy = false) {
    editing = true;
    let id = source?.yours && !copy ? source.id : undefined, was = id && source.stamp;
    const t = structuredClone(source?.yours ? fields(source) : blank);
    if (source && !source.yours) {
      // Built-ins may have special tools or need more room for their description.
      t.job = source.job;
      t.promise = source.promise.length <= 200 ? source.promise : source.promise.split('. ')[0] + '.';
    }
    if (source && !id) t.name = ('Copy of ' + source.name).slice(0, 80);
    const page = el('div', 'narrow wide'), layout = el('div', 'design'), form = el('form'), preview = el('div', 'preview');
    const title = el('h1', null, id ? 'Edit job template' : 'New job');
    page.append(title, buttons(button('Back to templates', () => library(id || source?.id || 'new'))));
    if (source && !source.yours) page.append(line(source.id === 'food'
      ? 'This copy uses only the words. It runs as an ordinary job without the meal planner’s special tools.'
      : 'Only the words are copied. Choose access and repeats below.'));
    function update() {
      preview.replaceChildren(el('h2', null, 'Card preview'), helpers.cardFor({ ...t, name: t.name.trim() || 'Job name',
        promise: t.promise.trim() || 'What it does for you', accessLabel: data.reach[t.reach], suggested: data.suggestions[t.size] }, true));
    }
    function text(key, max, rows) {
      const i = el(rows ? 'textarea' : 'input');
      i.id = 'design-' + key; i.required = true; i.maxLength = max; i.value = t[key];
      if (rows) i.rows = rows;
      i.addEventListener('input', () => { t[key] = i.value; update(); });
      return i;
    }
    function choose(key, title, options, changed) {
      const select = el('select');
      select.setAttribute('aria-label', title);
      for (const [v, label] of Object.entries(options)) select.append(new Option(label, v));
      select.value = String(t[key]);
      select.addEventListener('change', () => {
        t[key] = key === 'weekday' ? Number(select.value) : select.value;
        changed?.(); update();
      });
      return select;
    }
    function list(key, title, label, max) {
      const items = t[key], ol = el('ol');
      const add = button('Add ' + label, () => { items.push(''); draw(); ol.lastChild.querySelector('input').focus(); });
      function draw() {
        ol.replaceChildren();
        items.forEach((value, index) => {
          const li = el('li'), i = el('input');
          i.required = true; i.maxLength = 300; i.value = value;
          i.setAttribute('aria-label', label + ' ' + (index + 1));
          i.addEventListener('input', () => { items[index] = i.value; update(); });
          const remove = button('Remove', () => {
            items.splice(index, 1); draw();
            (ol.children[index]?.querySelector('input') || add).focus();
          });
          remove.setAttribute('aria-label', 'Remove ' + label + ' ' + (index + 1));
          li.append(buttons(i, remove)); ol.append(li);
        });
        add.disabled = items.length >= max; update();
      }
      form.append(el('h2', null, title + ' (optional)'), ol, buttons(add));
      draw();
    }
    form.append(field('Name', text('name', 80)), field('What it does for you', text('promise', 200)),
      field('What the AI should do', text('job', 8000, 6)));
    list('steps', 'Steps', 'step', 20);
    list('questions', 'Questions to ask the owner first', 'question', 12);
    form.append(line('You answer in Talk when you add the job. It uses your answers each time.'));
    const note = line('Internet jobs cannot use private mail or folders. Choose a folder or connect mail only when you add the job.');
    const access = () => { note.hidden = t.reach === 'none'; };
    form.append(field('What it may reach', choose('reach', 'Access', data.reach, access)), note);
    access();
    const schedule = el('div', 'schedule'), time = el('input'), day = choose('weekday', 'Day of the week', DAYS);
    time.type = 'time'; time.value = t.at; time.setAttribute('aria-label', 'Time');
    time.addEventListener('input', () => { t.at = time.value; update(); });
    const adjust = () => {
      day.hidden = t.when !== 'week'; time.hidden = !CLOCK.includes(t.when); time.required = !time.hidden;
      if (time.hidden && !t.at) time.value = t.at = '08:00';
    };
    schedule.append(choose('when', 'Repeats', { ...WHEN, hand: 'None · run by hand' }, adjust), day, time);
    adjust();
    form.append(el('h2', null, 'Repeats'), schedule, el('br'),
      field('Suggested model size', choose('size', 'Suggested model size', { small: 'Small', medium: 'Medium', large: 'Large' })),
      field('What it gives back', choose('output', 'What it gives back', { talk: 'A short answer in Talk', page: 'A page in the job’s tab' })));
    const save = el('button', 'main', 'Save'), target = el('select');
    save.type = 'submit'; target.setAttribute('aria-label', 'Try it on an assistant');
    for (const a of assistants) target.append(new Option(a.name, a.id));
    const run = button('Try it on…', () => { if (form.reportValidity()) store(true); });
    function store(tryIt) {
      return attempt(async () => {
        const saved = await change({ action: 'save', id, template: t, was });
        id = saved.id; was = saved.stamp;
        if (!tryIt) { library(id); message('Saved. You can add this job to any assistant.'); }
        else { message('Template saved.'); await helpers.addDesign(saved, target.value); editing = !window.smia.showing('helpers'); }
      });
    }
    form.addEventListener('submit', e => { e.preventDefault(); store(false); });
    form.append(status, buttons(save, button('Cancel', () => library(id || source?.id || 'new'))));
    if (assistants.length) form.append(line('Try it on an assistant to save the template and open a new job.'), buttons(target, run));
    else form.append(line('Save the template, then add an assistant to try it.'));
    layout.append(form, preview); page.append(layout);
    box.replaceChildren(page); box.scrollTop = 0; message(''); update(); $('design-name').focus();
  }
  window.smia.workslate = { async load() {
    if (editing) return;
    box.replaceChildren(status); message('Loading…');
    try {
      const [templates, home] = await Promise.all([get('/api/workslate'), get('/api/helpers')]);
      data = templates; assistants = home.assistants; library();
    } catch (e) { message(e.message, true); }
  } };
})();
