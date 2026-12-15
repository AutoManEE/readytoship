// Validates manifest.yml offline with Atlassian's own @forge/manifest validator (the one forge lint uses).
const path = require('path');
const { validate } = require('@forge/manifest');
(async () => {
  const res = await validate(false, path.join(__dirname, '..', 'manifest.yml'));
  const errs = (res.errors || []).filter((e) => e.level !== 'warning');
  for (const e of res.errors || []) console.log((e.level || 'error').toUpperCase(), '-', e.message, e.reference ? '(' + e.reference + ')' : '');
  console.log(res.success && !errs.length ? 'MANIFEST VALID' : 'MANIFEST INVALID');
  process.exit(res.success && !errs.length ? 0 : 1);
})();
