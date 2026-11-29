const mongoose = require('mongoose');

// A read-only copy of one player's character, shared with their campaign so the rest of the party
// can open it. The character itself still lives only on its owner's device; their app refreshes
// this copy. One per (campaign, player). Validation: server/campaignSheets.js.
const campaignSheetSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true, index: true },
    playerName: { type: String, required: true },
    characterId: { type: String, default: '' },   // the owner's local character id
    characterName: { type: String, default: '' },
    // What lists show without loading the whole sheet.
    summary: {
      race: { type: String, default: '' },
      classLabel: { type: String, default: '' },
      level: { type: Number, default: 0 },
      currentHp: { type: Number, default: 0 },
      maxHp: { type: Number, default: 0 },
      temporaryHp: { type: Number, default: 0 },
      armorClass: { type: Number, default: 0 },
      initiativeBonus: { type: Number, default: 0 },
      passivePerception: { type: Number, default: 0 },
      speed: { type: Number, default: 0 },
      conditions: { type: [String], default: [] },
    },
    // JSON text, not sub-documents: character maps are keyed by item/feature names, which may
    // contain `.` or start with `$`.
    sheetJson: { type: String, default: '{}' },
    homebrewJson: { type: String, default: '[]' },  // the homebrew items/spells this character uses
    avatarUrl: { type: String, default: '' },       // data:image/...;base64 or an http(s) link
    avatarSig: { type: String, default: '' },       // client fingerprint of the portrait it last SENT, to skip re-uploads
    hasAvatar: { type: Boolean, default: false },   // a usable portrait is stored (a rejected one keeps its sig, so it is not re-sent forever)
    charUpdatedAt: { type: String, default: '' },   // the character's own updatedAt when shared
  },
  { timestamps: true }
);

campaignSheetSchema.index({ campaignId: 1, playerName: 1 }, { unique: true });

module.exports = mongoose.model('CampaignSheet', campaignSheetSchema);
