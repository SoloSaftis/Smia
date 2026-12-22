// AI apps using Smia. Browsing the catalog never changes a connection.
(function () {
  const { el, button, toggle, get, post } = window.smia;
  let tab = 'tools', query = '', tools;
  const heading = text => el('h2', null, text);

  function matchingTools(list, search) {
    const q = search.trim().toLowerCase();
    const exact = list.find(t => t.name.toLowerCase() === q);
    if (exact) return [exact];
    const words = q.split(/\s+/);
    return list.filter(t => {
      const text = [t.name, t.category, t.description].join(' ').toLowerCase();
      return words.every(word => text.includes(word));
    });
  }

  function copyRow(label, value, secret = false) {
    const box = el('div', 'mcp-copy'), line = el('div', 'field');
    const code = el('code', null, value);
    const copy = button('Copy', async () => {
      try {
        const text = secret ? (await post('/api/mcp-header', {})).header : value;
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Copied';
      } catch {
        if (!secret) window.getSelection()?.selectAllChildren(code);
        copy.textContent = secret ? 'Copy failed' : 'Selected';
      }
    });
    copy.setAttribute('aria-label', 'Copy ' + label);
    line.append(code, copy);
    box.append(el('b', null, label), line);
    return box;
  }

  function example({ name, inputSchema }) {
    const args = {};
    const fields = {
      row: '012', rows: ['012', '015'], query: name === 'model_search' ? 'small gguf' : 'login',
      evidence: 'node --test tests/login.test.mjs passed all 12 tests. Signing in returns to the requested page.',
      question: 'Which language should open first?', repo: 'owner/model-GGUF', model: 'example.gguf',
      link: 'https://huggingface.co/owner/model-GGUF/blob/main/example.gguf', id: 'download-id',
    };
    for (const key of inputSchema.required) {
      const spec = inputSchema.properties[key];
      args[key] = fields[key] ?? spec.const ?? spec.enum?.[0] ?? '';
    }
    if (name === 'todo_add') {
      args.row = 'login-redirect';
      args.data = { title: 'Return to the page after login', note: 'Signing in from an order opens the home page. Keep the original local path so the user can finish the order.',
        acceptance: ['Login from an order returns to it', 'External return URLs are refused'], verify: 'node --test tests/login.test.mjs',
        files: ['src/login.js', 'tests/login.test.mjs'], outOfScope: 'Account creation', priority: 'normal', kind: 'bug', effort: 'medium', systems: [] };
    }
    if (name === 'todo_update') args.log = 'Checked how the login page handles the return path.';
    if (name === 'todo_ask') Object.assign(args, { options: ['English', 'Norwegian'], recommended: 'English', why: 'Matches the help pages.' });
    if (name === 'todo_done') args.version = '1.5.0';
    if (name === 'todo_tools') args.query = 'pdf';
    return JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, null, 2);
  }

  function card(tool, expand) {
    const d = el('details', 'card'), title = el('summary', null, tool.name);
    d.open = expand;
    d.dataset.tool = tool.name;
    title.title = tool.description;
    title.setAttribute('aria-label', tool.name);
    d.append(title, el('p', null, tool.description), el('b', null, tool.inputs.length ? 'Inputs' : 'No inputs'));
    for (const input of tool.inputs) {
      const field = el('p');
      field.append(el('code', null, input.name), el('small', input.required ? 'mcp-required' : '', ' · ' + input.type + (input.required ? ' · required' : ' · optional')));
      field.append(el('span', 'muted', input.description));
      d.append(field);
    }
    d.append(copyRow('Example call', example(tool)));
    return d;
  }

  function catalog() {
    const bar = el('div', 'field mcp-search'), search = el('input'), count = el('p', 'muted'), results = el('div');
    search.type = 'search';
    search.placeholder = 'Search tools by name, category or description';
    search.setAttribute('aria-label', 'Search tools');
    search.value = query;
    count.setAttribute('role', 'status');
    const clear = button('Clear', () => { search.value = ''; filter(); search.focus(); });
    function filter() {
      query = search.value;
      clear.disabled = !query;
      const matches = matchingTools(tools, query);
      count.textContent = matches.length ? matches.length + (matches.length === 1 ? ' tool' : ' tools') + ' an AI can use' : 'No matching tools';
      results.replaceChildren();
      for (const category of ['Your to-do list', 'Projects and rules', 'Models and runtimes', 'Git', 'Other']) {
        const group = matches.filter(t => t.category === category).sort((a, b) => a.name.localeCompare(b.name));
        if (!group.length) continue;
        const grid = el('div', 'cards mcp-grid');
        grid.append(...group.map(tool => card(tool, matches.length <= 3)));
        results.append(heading(category), grid);
      }
    }
    search.addEventListener('input', filter);
    bar.append(search, clear);
    filter();
    return [bar, count, results];
  }

  function connection({ settings: s, mcp, board, boards }, { option, choose, save }) {
    const sep = board.includes('\\') ? '\\' : '/';
    const join = file => board + sep + file.replace('/', sep);
    const quote = file => sep === '\\' ? '"' + file + '"' : "'" + file.replaceAll("'", "'\\''") + "'";
    const script = join('mcp/server.mjs'), command = 'node ' + quote(script);
    const server = { command: 'node', args: [script] };
    const port = el('input'), password = el('input');
    port.type = 'number'; port.min = 1024; port.max = 65535; port.required = true;
    port.value = port.defaultValue = String(s.mcpPort);
    port.setAttribute('aria-label', 'MCP port');
    password.type = 'password'; password.autocomplete = 'new-password'; password.maxLength = 256;
    password.pattern = '[!-~]*';
    password.title = 'Use letters, numbers or punctuation without spaces.';
    password.placeholder = mcp.passwordSet ? 'Saved · type to replace' : 'Optional';
    password.setAttribute('aria-label', 'MCP password');
    const choices = [['', 'Use the launch folder'], ...boards.map(b => [b.key, b.label])];
    if (s.mcpProject && !boards.some(b => b.key === s.mcpProject)) choices.push([s.mcpProject, s.mcpProject + ' (missing)']);
    const project = choose('HTTP project', s.mcpProject, choices, () => {});
    project.dataset.keep = '1';
    function apply(on) {
      if (!port.reportValidity() || !password.reportValidity()) return;
      const change = { mcpHttp: on, mcpPort: Number(port.value) };
      if (!mcp.fixedProject) change.mcpProject = project.value;
      if (password.value) change.mcpPassword = password.value;
      password.value = '';
      save(change);
    }
    const label = 'Let AI apps on this computer connect while Smia runs';
    const power = toggle(s.mcpHttp ? 'On' : 'Off', s.mcpHttp, on => on ? apply(true) : save({ mcpHttp: false }));
    power.setAttribute('aria-label', label);
    const address = 'http://127.0.0.1:' + s.mcpPort;
    const status = el('p', mcp.error ? 'err' : mcp.running ? 'mcp-running' : 'muted',
      mcp.error ? "Couldn't start: " + mcp.error : mcp.running ? 'Running: ' + mcp.url : 'Off');
    status.setAttribute('role', 'status');
    const actions = el('div', 'btns');
    actions.append(button(mcp.error ? 'Try again' : 'Save connection', () => apply(s.mcpHttp), 'main'));
    if (mcp.passwordSet) actions.append(button('Remove password', () => save({ mcpPassword: '' })));
    const modelsLabel = 'Let AI apps download, remove and connect models';
    const models = toggle(s.mcpModels ? 'On' : 'Off', !!s.mcpModels, on => save({ mcpModels: on }));
    models.setAttribute('aria-label', modelsLabel);
    return [
      heading('What AI apps may do'),
      el('p', 'muted', 'A connected AI app can read and change the to-do list, use the project\'s Git (commit, switch and merge branches), and list, test, start and stop models. It cannot change Smia\'s settings.'),
      option(modelsLabel, 'Off: an AI app can only suggest it, and you do it here. Downloads are large, and a removed model is gone.', models),
      heading('Apps that start Smia themselves (stdio)'),
      el('p', 'muted', 'The app starts Node in the project folder. Set TODO_PROJECT in its environment to choose a specific list.'),
      copyRow('Claude Code', 'claude mcp add --scope user smia -- ' + command),
      copyRow('Codex', 'codex mcp add smia -- ' + command),
      copyRow('Gemini CLI (~/.gemini/settings.json)', JSON.stringify({ mcpServers: { smia: server } }, null, 2)),
      copyRow('Claude Desktop, Cursor, LM Studio or Jan (mcp.json)', JSON.stringify({ mcpServers: { smia: server } }, null, 2)),
      copyRow('VS Code (.vscode/mcp.json)', JSON.stringify({ servers: { smia: { type: 'stdio', ...server } } }, null, 2)),
      option('Grok, Gemini and local AI in Smia', 'Nothing to set up: when you talk with Grok, Gemini or a model server you connected (Ollama, LM Studio, llama.cpp) in Smia\'s chat, Smia starts these same tools for it itself (stdio), for the open project. The coordinator on this computer reads the board directly and needs no tools.', el('span', 'tag good', 'Built in')),
      heading('Apps that connect to a server (HTTP)'),
      option(label, 'Only programs on this computer can connect; web pages are refused. Without a password, any of those programs can use these tools. The password guards this port only: a program that can use Smia itself can also read or change it.', power),
      option('Project', mcp.running ? (mcp.project ? 'Connected to ' + mcp.project : 'No folder match. Choose a project to use board tools.') : 'Only this project’s list can be used.',
        mcp.fixedProject ? el('code', null, mcp.fixedProject) : project),
      option('Port', 'Use a different port from Smia.', port),
      option('Password (optional)', 'Use letters, numbers or punctuation without spaces. Saving changes disconnects current clients.', password),
      actions, status,
      copyRow('Streamable HTTP address', address + '/mcp'), copyRow('Older apps (SSE)', address + '/sse'),
      ...(mcp.passwordSet ? [copyRow('Header to send', 'Authorization: Bearer ••••••••', true)] : []),
      copyRow('Run without the window (enable HTTP first)', 'node ' + quote(join('server/server.mjs'))),
      heading('From a terminal'), copyRow('Start a stdio session', command),
      copyRow('List projects', 'node ' + quote(join('bin/todo.mjs')) + ' projects'),
    ];
  }

  window.smia.mcpApps = {
    async load() { tools = (await get('/api/mcp-tools')).tools; },
    page(info, controls) {
      const tabs = controls.seg('AI apps', tab, [['tools', 'Tools'], ['connection', 'Connection (MCP)']], value => {
        tab = value;
        controls.paint();
      });
      return [tabs, ...(tab === 'connection' ? connection(info, controls) : tools ? catalog() : [el('p', 'muted', 'Loading tools…')])];
    },
  };
})();
