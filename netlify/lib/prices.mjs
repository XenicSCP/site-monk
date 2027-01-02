// Everything that the bank lets a player buy, find and sell, and for how many coins. The game has the same numbers on its prefabs
// and in its lists. Something new in the game must be added here too, or the bank refuses it. Never rename anything.
export default {
  "gear": { "bag": 250, "knife": 300, "revolver": 800, "keycard level 1": 100, "keycard level 2": 200, "keycard level 3": 350, "keycard level 4": 600, "keycard zone manager": 400, "keycard exit access": 700 },
  "loot": { "gold": 250, "diamond": 400, "doc049": 150, "doc096": 150, "doc106": 150, "bag": 0 },
  "cosmetics": {
    "hat": { "bucket": 250, "tophat": 750, "crown": 3000, "cowboy": 500, "cone": 300, "hardhat": 300, "party": 200, "chef": 400 },
    "face": { "shades": 400, "monocle": 600, "nose": 150, "patch": 250, "tache": 250 },
    "neck": { "bow": 200, "tie": 250, "scarf": 300, "chain": 1200 },
    "back": { "cape": 1000, "wings": 2000, "jetpack": 1500 }
  },
  // Not for coins: the bank gives these itself. "boost" is for who boosts the Discord server, see boost.mjs.
  "rewards": { "hat": ["boost"] },
  "packs": { "coins_1000": 1000, "coins_2750": 2750, "coins_6000": 6000, "coins_13000": 13000 }
};
