// SPDX-License-Identifier: AGPL-3.0-or-later
// Running the plans for one file: the first plan that works wins, and a failed attempt cleans up after itself.
const fs = require('fs');
const path = require('path');
const { extOf, baseOf, labelOf } = require('../catalog/formats');
const { withContext, CancelledError } = require('../engine-kit/context');
const { removeOutputs, releaseOutputs } = require('../engine-kit/outputs');
const { unlock, unlocksToCopy } = require('../engine-kit/lock');
const { scaled } = require('../engine-kit/progress');
const { levelOf } = require('../catalog/compress-levels');
const { getEngines } = require('../engines/registry');
const { plansFor } = require('./plans');
const { withTempDir, withTempFile, keepDownloadMark } = require('#shared/node/fs');
const log = require('#shared/node/log');

const MIN_SAVING = 0.05;

// onProgress(fraction 0..1) is forwarded by engines that can report it (video/audio); for a two-step chain it is split in half.
async function runPlan(plan, src, dir, base, onProgress) {
  const engines = getEngines();
  if (plan.length === 1) return plan[0].engine.run({ src, from: plan[0].from, to: plan[0].to, dir, base, engines, onProgress });
  return withTempDir(async (tmp) => {
    const [first, second] = plan;
    const [mid] = await first.engine.run({ src, from: first.from, to: first.to, dir: tmp, base, engines, onProgress: scaled(onProgress, 0, 0.5) });
    return second.engine.run({ src: mid, from: second.from, to: second.to, dir, base, engines, onProgress: scaled(onProgress, 0.5, 0.5) });
  });
}

// Convert one file next to the original, or into outDir. Resolves with the list of files written.
// signal (AbortSignal): cancel it to kill the helper programs and delete any partial output.
// password (a Buffer): the one a protected file needs. A PDF or Office file is unlocked into a temporary copy that the plans then read; an archive
// gets the password from the conversion's context, and so does Compress, which opens a protected PDF itself so that the copy is protected too.
// For to === 'compress' the files written are named "name.pomelo", and the result is deleted unless it is MIN_SAVING smaller, which
// resolves with [] (already small). level (1 to 5, 3 when missing or wrong): how far Compress goes, see catalog/compress-levels.js. plainCopy: compress a signed or PDF/A file anyway, as a copy without its signature or PDF/A label.
async function convertFile(src, to, { onProgress, signal, outDir, password, plainCopy, level } = {}) {
  const from = extOf(src);
  const dir = outDir || path.dirname(src);
  const compressing = to === 'compress';
  const base = compressing ? `${baseOf(src)}.pomelo` : baseOf(src);
  const plans = plansFor(from, to);
  if (!plans.length) throw new Error(`No converter available for .${from} to ${labelOf(to)}`);
  const size = from === 'folder' ? 0 : fs.statSync(src).size;
  if (from !== 'folder' && size === 0) throw new Error('This file is empty');
  if (signal?.aborted) throw new CancelledError();

  const started = Date.now();
  const what = `${from} to ${to}, ${(size / 1048576).toFixed(1)} MB`;
  let used = '';
  const ctx = { signal, outputs: [], password, plainCopy, level: levelOf(level) };
  const attempt = async (file) => {
    let firstErr;                                                                         // the best engine's reason: the fallbacks' are usually less to the point
    for (const plan of plans) {
      const mark = ctx.outputs.length;
      try {
        const outs = await runPlan(plan, file, dir, base, onProgress);
        if (signal?.aborted) { removeOutputs(ctx.outputs); throw new CancelledError(); }   // an engine that cannot be interrupted finished anyway
        used = plan.map((s) => s.engine.name).join('+');
        return outs;
      } catch (e) {
        if (e instanceof CancelledError || signal?.aborted) { removeOutputs(ctx.outputs); throw new CancelledError(); }
        removeOutputs(ctx.outputs.splice(mark));                                          // leftovers of a failed attempt
        firstErr ||= e;
        console.warn(`[convert] ${plan.map((s) => s.engine.name).join('+')} failed: ${e.message}`);
      }
    }
    throw firstErr;
  };
  try {
    let outs = await withContext(ctx, () => (password && !compressing && unlocksToCopy(from)
      ? withTempFile(from, async (copy) => { await unlock(src, password, copy, getEngines()); return attempt(copy); })
      : attempt(src)));
    for (const out of outs) {
      try { keepDownloadMark(src, out); } catch (e) { log('could not keep the downloaded-file mark,', what, e.code); }   // the output is still wanted
    }
    if (!compressing) {
      log('converted', what, 'with', used, 'in', log.took(started));
      return outs;
    }
    const after = outs.reduce((sum, file) => sum + fs.statSync(file).size, 0);
    const kept = outs.length > 0 && after <= size * (1 - MIN_SAVING);
    if (!kept) {
      for (const file of outs) fs.rmSync(file);      // not removeOutputs, which ignores a failure: a leftover must not pass for a result
      outs = [];
    }
    const result = after ? `to ${(after / 1048576).toFixed(1)} MB, ${((1 - after / size) * 100).toFixed(1)}% smaller,` : 'kept nothing,';
    log(kept ? 'compressed' : 'already small', what, result, 'with', used, 'at level', ctx.level, 'in', log.took(started));
    return outs;
  } catch (e) {
    log(e instanceof CancelledError ? 'cancelled' : 'failed', 'converting', what, 'after', log.took(started));
    throw e;
  } finally {
    releaseOutputs(ctx.outputs);
  }
}

module.exports = { convertFile };
