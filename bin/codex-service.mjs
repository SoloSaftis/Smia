// Configure one Linux login service per project. Never take program paths from a task.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { smiaFolder } from '../server/settings.mjs';
import { execFileSync } from 'node:child_process';
import { HERE, REGISTRY, findList } from '../server/store.mjs';

const root = path.dirname(HERE);
const marker = '# Managed by ToDoBoard Codex setup';
const checkKey = key => {
  if (!/^[a-z0-9-]{2,40}$/.test(key || '')) throw Error('Expected a registered project key.');
};
function quote(value) {
  if (/[\x00-\x1f"$\\]/.test(value)) throw Error('Unsupported character in service path');
  return '"' + value.replaceAll('%','%%') + '"';
}
export function unit({personal, key, repo, state, data, codex, auth, automatic = false, registry = REGISTRY }) {
  checkKey(key);
  const login = path.dirname(auth);
  if (path.basename(data) !== '.todo' || [root,repo,login,state].some(p => p === data || p.startsWith(data+'/')))
    throw Error('Keep the list in a dedicated .todo directory.');
  const ro = [...new Set([root, repo, registry, codex, process.execPath])];
  return `${marker}
[Unit]
Description=ToDoBoard Codex workers for ${key}
After=todoboard.service
StartLimitIntervalSec=300
StartLimitBurst=3

[Service]
Type=simple
WorkingDirectory=${quote(root).slice(1,-1)}
Environment=${quote('TODO_REGISTRY='+registry)}
Environment=${quote('TODO_CODEX_STATE='+state)}
Environment=${quote('CODEX_HOME='+login)}
${personal ? 'Environment='+quote('TODO_SMIA='+personal)+'\n' : ''}Environment=${quote('PATH='+path.dirname(process.execPath)+':/usr/local/bin:/usr/bin:/bin')}
ExecStart=${[process.execPath,'bin/coordinator.mjs',automatic ? '--codex-auto' : '--start-only',key,automatic ? '2' : '8',process.execPath,'bin/codex-worker.mjs',key,repo,state,codex].map(quote).join(' ')}
Restart=on-failure
RestartSec=15
TimeoutStopSec=12
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=tmpfs
BindReadOnlyPaths=${ro.map(quote).join(' ')}${personal ? ' '+quote('-'+personal) : ''}
BindPaths=${[data,state,login].map(quote).join(' ')}
InaccessiblePaths=-/mnt -/media -/run/media

[Install]
WantedBy=default.target
`;
}
export function install(action, key, source, ...extra) {
  if (process.platform !== 'linux') throw Error('The login service requires Linux with systemd.');
  if (extra.length || !key) throw Error('Usage: --codex|--codex-auto PROJECT [GIT_ROOT] | --remove-codex PROJECT (ToDoBoard\'s installer passes these)');
  checkKey(key);
  process.umask(0o077);
  const home = os.homedir();
  const name = 'todoboard-codex-'+key+'.service';
  const folder = path.join(process.env.XDG_CONFIG_HOME || path.join(home,'.config'),'systemd/user');
  const file = path.join(folder,name);
  const ctl = (...args) => execFileSync('systemctl',['--user',...args],{stdio:'inherit'});
  if (fs.existsSync(file) && !fs.readFileSync(file,'utf8').startsWith(marker+'\n'))
    throw Error('Existing unit is not managed by ToDoBoard.');
  const state = path.join(home,'.local/state/todoboard',key);
  if (action === '--remove-codex') {
    if (fs.existsSync(file)) {
      ctl('disable','--now',name);
      fs.rmSync(path.join(state,'heartbeat'),{force:true});
      fs.unlinkSync(file);
      ctl('daemon-reload');
    }
    return;
  }
  const data = path.dirname(fs.realpathSync(findList(key).file));
  const repo = fs.realpathSync(execFileSync('git',['-C',source || data,'rev-parse','--show-toplevel'],{encoding:'utf8'}).trim());
  if (data === repo || data === home || !data.startsWith(home+'/') || !repo.startsWith(home+'/'))
    throw Error('Use a dedicated list directory and a Git checkout under your home directory.');
  const codex = fs.realpathSync(execFileSync('which',['codex'],{encoding:'utf8'}).trim());
  const auth = path.join(process.env.CODEX_HOME || path.join(home,'.codex'),'auth.json');
  if (path.dirname(auth) === home || !path.dirname(auth).startsWith(home+'/')) throw Error('Use a dedicated Codex home under your home directory.');
  if (!fs.existsSync(auth)) throw Error('Run codex login first. File-based credentials are required.');
  execFileSync(codex,['login','status'],{stdio:'inherit'});
  const automatic = action === '--codex-auto';
  const text = unit({personal:smiaFolder(),automatic,key,repo,state,data,codex,auth,registry:fs.realpathSync(REGISTRY)});
  fs.mkdirSync(state,{recursive:true,mode:0o700});
  fs.mkdirSync(smiaFolder(),{recursive:true}); // the owner's settings and context, read by every worker
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(file+'.tmp',text,{mode:0o600,flag:'wx'});
  fs.renameSync(file+'.tmp',file);
  ctl('daemon-reload');
  ctl('enable',name);
  ctl('restart',name);
  ctl('is-active',name);
  console.log(automatic ? 'Automatic mode for' : 'Start-only mode for',key,'using',repo,'— results in',state);
}
