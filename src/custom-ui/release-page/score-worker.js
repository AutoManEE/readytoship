// Reads and scores an uploaded file away from the page, so a big file never freezes it.
// Same engine as everywhere else (readUpload and buildUploadView); the page falls back to running them itself if a worker cannot start.
import { buildUploadView, readUpload } from '../../engine/upload.js';

self.onmessage = async (e) => {
  const { id, op, args } = e.data || {};
  try {
    let result;
    if (op === 'read') {
      self.postMessage({ id, progress: 'Reading ' + args.name + '…' });
      result = await readUpload(args.name, args.bytes);
    } else if (op === 'score') {
      self.postMessage({ id, progress: 'Scoring ' + args.count + ' tasks…' });
      result = buildUploadView(args.tasks, args.opts);
    } else throw new Error('Unknown job.');
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, message: err && err.message ? err.message : 'This file could not be read.' });
  }
};
