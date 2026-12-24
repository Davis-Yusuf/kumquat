// SPDX-License-Identifier: AGPL-3.0-or-later
// The conversion queue: a few jobs at once, video one at a time, each cancellable. No Electron in here, so it is tested on its own.
// Every change of a job is reported to onJob as { id, state, progress: 0..1 or null, outputs, error }.
const os = require('os');

// Error codes from the file system, in words.
const PLAIN = {
  ENOSPC: 'There is no space left on the disk',
  EACCES: 'Kumquat is not allowed to write there. Choose another folder to save to',
  EPERM: 'Kumquat is not allowed to write there. Choose another folder to save to',
  EROFS: 'That place is read-only. Choose another folder to save to',
  ENOENT: 'The file is no longer there',
};
// PasswordError kinds that typing a (different) password can fix.
const ASKABLE = new Set(['needed', 'wrong']);

class Queue {
  // run(job, { signal, onProgress }) -> [paths written]. isVideo(job): whether the job must not run beside another video.
  constructor({ run, onJob = () => {}, isVideo = () => false, concurrency = Math.min(3, os.cpus().length || 1) }) {
    Object.assign(this, { run, onJob, isVideo, concurrency });
    this.waiting = [];
    this.running = new Map();      // id -> job
    this.idlers = [];
  }

  has(id) { return this.running.has(id) || this.waiting.some((j) => j.id === id); }

  busy() { return this.running.size > 0 || this.waiting.length > 0; }

  // Resolves once nothing is queued or running, so after cancelAll() the partial files are gone.
  idle() { return this.busy() ? new Promise((resolve) => this.idlers.push(resolve)) : Promise.resolve(); }

  // job: { id, path, to, outDir?, password?: Buffer }. The queue owns the password and overwrites it when the job ends.
  add(job) {
    if (this.has(job.id)) { job.password?.fill(0); return false; }
    this.waiting.push({ ...job, controller: new AbortController(), progress: null });
    this.emit(job.id, 'queued');
    this.pump();
    return true;
  }

  cancel(id) {
    const index = this.waiting.findIndex((j) => j.id === id);
    if (index >= 0) {
      const [job] = this.waiting.splice(index, 1);
      job.password?.fill(0);
      this.emit(id, 'cancelled');
      this.settle();
      return;
    }
    this.running.get(id)?.controller.abort();      // reported once the conversion has stopped and cleaned up
  }

  cancelAll() {
    for (const id of [...this.waiting.map((j) => j.id), ...this.running.keys()]) this.cancel(id);
  }

  emit(id, state, { progress = null, outputs = [], error = null } = {}) {
    this.onJob({ id, state, progress, outputs, error });
  }

  settle() {
    if (!this.busy()) for (const resolve of this.idlers.splice(0)) resolve();
  }

  pump() {
    while (this.running.size < this.concurrency) {
      const videoRunning = [...this.running.values()].some((j) => j.video);
      const index = this.waiting.findIndex((j) => !(videoRunning && this.isVideo(j)));
      if (index < 0) return;
      const [job] = this.waiting.splice(index, 1);
      job.video = this.isVideo(job);
      this.running.set(job.id, job);
      this.start(job);
    }
  }

  async start(job) {
    const { signal } = job.controller;
    let result;
    this.emit(job.id, 'running');
    try {
      const outputs = await this.run(job, {
        signal,
        onProgress: (value) => {
          if (signal.aborted || !this.running.has(job.id) || !Number.isFinite(value)) return;
          job.progress = Math.max(job.progress ?? 0, Math.min(1, value));
          this.emit(job.id, 'running', { progress: job.progress });
        },
      });
      result = ['done', { progress: 1, outputs }];
    } catch (e) {
      if (signal.aborted || e.name === 'CancelledError') result = ['cancelled'];
      else if (e.name === 'PasswordError' && ASKABLE.has(e.kind)) result = ['password', { error: e.message }];
      else if (e.name === 'FolderError') result = ['failed', { error: e.message }];      // already plain, and it names the folder
      else result = ['failed', { error: PLAIN[e.code] || e.message || 'The conversion failed' }];
    }
    job.password?.fill(0);
    this.running.delete(job.id);
    this.emit(job.id, ...result);
    this.pump();
    this.settle();
  }
}

module.exports = { Queue };
