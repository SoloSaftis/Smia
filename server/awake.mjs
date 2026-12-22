// Keeps this computer from going to sleep while non-stop work is going on. The screen may lock and
// turn off as usual. The hold ends with this process, however it ends.
import { spawn } from 'node:child_process';

const COMMAND = {
  linux: ['systemd-inhibit', '--what=sleep:idle', '--who=ToDoBoard', '--why=Non-stop work on the board', '--mode=block', 'cat'],
  darwin: ['caffeinate', '-i', 'cat'],
  win32: ['powershell', '-NoProfile', '-Command', 'Add-Type -Name P -Namespace W -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);\'; [void][W.P]::SetThreadExecutionState(2147483649); [void][Console]::In.ReadToEnd()'],
};
export class Awake {
  #child = null; #failedAt = 0;
  constructor(command = COMMAND[process.platform]) { this.command = command; }
  get held() { return Boolean(this.#child); }
  set(on) {
    if (on === this.held) return;
    if (!on) { this.#child.stdin.end(); this.#child = null; return; } // "cat" ends when its input closes
    if (!this.command || Date.now() - this.#failedAt < 60000) return;
    const child = this.#child = spawn(this.command[0], this.command.slice(1), { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    const gone = () => { if (this.#child === child) { this.#child = null; this.#failedAt = Date.now(); } };
    child.on('error', gone); child.on('close', gone); child.stdin.on('error', () => {});
  }
}
