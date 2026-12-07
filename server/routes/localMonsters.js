const express = require('express');
const router = express.Router();
const { readLocalMonsters } = require('../localMonsters');

// GET / → { present, entries, error? } from this computer's own Monster Manual import.
// server.js mounts this behind requireLocal: other LAN devices get 403, and it is never added to
// the campaign server (which is exposed to the internet).
router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(readLocalMonsters());
});

module.exports = router;
