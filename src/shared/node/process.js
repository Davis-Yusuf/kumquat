// SPDX-License-Identifier: AGPL-3.0-or-later
// Running helper programs. Every helper starts in a process group of its own, so that stopping it also stops what it started
// (soffice starts soffice.bin). runCapture resolves with stdout and rejects with the program's last meaningful line when it fails.
// Every child is tracked, so quitting in the middle of a job does not leave LibreOffice, FFmpeg or Python running.
const { spawn } = require('child_process');
const { helperEnv } = require('./env');

const GRACE_MS = 2000;
const children = new Set();
const dying = new Map();          // process group -> the timer that will SIGKILL it
let watcher = null;

// fn(pid, running): told of every helper group that starts and ends, so another process can stop them if this one cannot.
const onHelpers = (fn) => { watcher = fn; };

function spawnHelper(cmd, args, { cwd, env, stdio } = {}) {
  const child = spawn(cmd, args, { cwd, stdio, detached: true, env: helperEnv(env) });
  if (child.pid) {
    const { pid } = child;
    children.add(child);
    watcher?.(pid, true);
    child.once('exit', () => {
      children.delete(child);
      if (!dying.has(pid)) watcher?.(pid, false);
    });
  }
  return child;
}

const signalGroup = (pid, signal) => { try { process.kill(-pid, signal); return true; } catch { return false; } };

// SIGTERM to the helper's group, then SIGKILL to whatever is left of it two seconds later.
function killTree(child) {
  const { pid } = child;
  if (!pid || dying.has(pid)) return;
  signalGroup(pid, 'SIGTERM');
  const timer = setTimeout(() => {
    signalGroup(pid, 'SIGKILL');
    dying.delete(pid);
    watcher?.(pid, false);
  }, GRACE_MS);
  timer.unref();
  dying.set(pid, timer);
}

// SIGKILL at once, for the moment before this process ends. Also takes a process that leads no group.
function killTreeNow(pid) {
  if (signalGroup(pid, 'SIGKILL')) return;
  try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
}

function killAll() {
  for (const [pid, timer] of dying) { clearTimeout(timer); signalGroup(pid, 'SIGKILL'); }
  dying.clear();
  for (const child of children) signalGroup(child.pid, 'SIGKILL');
  children.clear();
}
process.on('exit', killAll);

// Kill `child` when `signal` aborts (at once if it already has). Returns a function that stops listening.
function killOnAbort(child, signal) {
  if (!signal) return () => {};
  if (signal.aborted) { killTree(child); return () => {}; }
  const onAbort = () => killTree(child);
  signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

// Calls onLine(line) for every line a stream produces as it arrives (a carriage return ends a line too, which is how
// console progress bars redraw themselves).
function watchLines(stream, onLine) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const parts = (rest + chunk).split(/\r\n|\r|\n/);
    rest = parts.pop();
    for (const line of parts) if (line) { try { onLine(line); } catch { /* a bad progress parser must never fail a conversion */ } }
  });
}

// The last line of a program's output that says something: words, not a progress bar, and not a logger's [INFO] chatter.
const lastMeaningfulLine = (text, fallback = 'unknown error') => String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => /[A-Za-z]{3}/.test(l) && !/^\[(INFO|WARNING)\]/.test(l)).pop() || fallback;

// How far a job is, from "45%" (0..1), or undefined when the line says nothing about it.
function parsePercent(line) {
  const m = /(\d{1,3})\s*%/.exec(line);
  return m ? Math.min(100, +m[1]) / 100 : undefined;
}

// env: extra environment variables for the child. onLine: each output line while the program runs (progress).
// signal: an AbortSignal; aborting it kills the program and rejects (with the program's message, or at once if already aborted).
// input: written to the program's standard input, which is always closed afterwards: 7-Zip waits at its password prompt for as long as
// the pipe stays open, and with it closed it gives up at once. maxBuffer: the most output kept; past it the program is stopped.
function runCapture(cmd, args, { timeout = 180000, cwd, env, onLine, signal, input, maxBuffer = 16 * 1024 * 1024 } = {}) {
  if (signal?.aborted) return Promise.reject(new Error('Cancelled'));
  return new Promise((resolve, reject) => {
    const child = spawnHelper(cmd, args, { cwd, env });
    const out = [];
    const err = [];
    let size = 0;
    let failure = '';
    const giveUp = (why) => { failure ||= why; killTree(child); };
    child.on('error', (e) => { failure ||= e.message; reject(e); });
    if (!child.pid) return;                                                             // the 'error' event says why
    for (const [stream, kept] of [[child.stdout, out], [child.stderr, err]]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBuffer) giveUp('The program wrote too much output'); else kept.push(chunk);
      });
      if (onLine) watchLines(stream, onLine);
    }
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    const timer = setTimeout(() => giveUp('The program took too long and was stopped'), timeout);
    const stop = killOnAbort(child, signal);
    child.on('close', (code, killedBy) => {
      clearTimeout(timer);
      stop();
      if (code === 0 && !failure) return resolve(out.join(''));
      const fallback = `The program ended with ${killedBy || `code ${code}`}`;           // pdf2docx and friends log progress to stderr
      reject(new Error(failure || lastMeaningfulLine(err.join('') || out.join(''), fallback)));
    });
  });
}

module.exports = { spawnHelper, onHelpers, killTree, killTreeNow, killAll, killOnAbort, lastMeaningfulLine, parsePercent, runCapture };
