const express = require('express');
const router = express.Router();
const { readInbox, DEFAULT_DIR } = require('../homebrewInbox');

// Read-only, and deliberately NOT behind requireDb: the inbox is plain files, and homebrew itself
// is local-first. HOMEBREW_INBOX_DIR points it elsewhere (browser tests use a scratch folder).
router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(readInbox(process.env.HOMEBREW_INBOX_DIR || DEFAULT_DIR));
});

module.exports = router;
