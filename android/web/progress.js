/* Android checkpoint storage. The payload is the browser game's public save-code format. */
window.CandyProgress = (() => {
  const key = "candybox2.progress.v1";
  const maxSize = 160000;
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const stringValue = /^[a-zA-Z0-9_]+$/;
  const languages = new Set("br cz de el en es fr hu id it kr nl pl ru se tr uk zh".split(" "));
  const equipment = {
    gameWeaponSelected: "getWeapons",
    gameHatSelected: "getHats",
    gameBodyArmourSelected: "getBodyArmours",
    gameGlovesSelected: "getGloves",
    gameBootsSelected: "getBoots"
  };
  let defaults;
  let game;
  let lastWritten = "";
  let blocked = false;

  function registeredValues() {
    return {
      bool: Saving.getAllBools(),
      number: Saving.getAllNumbers(),
      string: Saving.getAllStrings()
    };
  }

  function encode(values) {
    return Object.entries(values).flatMap(([type, entries]) =>
      Object.entries(entries).map(([name, value]) => type + " " + name + "=" + value)
    ).join(", ");
  }

  function normalize(code) {
    if (typeof code !== "string" || code.length > maxSize) throw Error("Save code is missing or too large.");
    const values = Object.fromEntries(Object.entries(defaults).map(([type, entries]) => [type, {...entries}]));
    const knownTypes = new Map(Object.entries(defaults).flatMap(([type, entries]) =>
      Object.keys(entries).map(name => [name, type])
    ));
    const seen = new Set();
    const parts = code.trim().replace(/,\s*$/, "").split(",");
    for (const part of parts) {
      const entry = /^\s*(bool|number|string)\s+([a-zA-Z0-9_]+)\s*=\s*(\S+)\s*$/.exec(part);
      if (!entry) throw Error("The save code contains an incomplete or unrecognized field.");
      const [, type, name, text] = entry;
      if (seen.has(name)) throw Error("The save code contains duplicate fields.");
      seen.add(name);
      if (knownTypes.has(name) && knownTypes.get(name) !== type) throw Error("A save field has the wrong type.");
      let value = text;
      if (type === "bool") {
        if (text !== "true" && text !== "false") throw Error("The save contains an invalid option.");
        value = text === "true";
      } else if (type === "number") {
        value = Number(text);
        if (!numeric.test(text) || !Number.isFinite(value)) throw Error("The save contains an invalid number.");
      } else if (!stringValue.test(text)) {
        throw Error("The save contains invalid text.");
      }
      if (knownTypes.has(name)) values[type][name] = value;
    }
    const numbers = values.number;
    if (!seen.has("gameCandiesCurrent") || !seen.has("gameCandiesMax") ||
        numbers.gameCandiesCurrent < 0 || numbers.gameCandiesCurrent > numbers.gameCandiesMax) {
      throw Error("This code is missing valid Candy Box 2 progress.");
    }
    if (!languages.has(values.string.gameLanguage)) throw Error("The game's language in this save is unsupported.");
    if (!["normal", "hard"].includes(values.string.gameGameMode)) throw Error("The game's mode in this save is unsupported.");
    for (const [name, getter] of Object.entries(equipment)) {
      const value = values.string[name];
      if (value !== defaults.string[name] && !Object.hasOwn(game[getter](), value)) {
        throw Error("This save refers to unrecognized equipment.");
      }
    }
    return encode(values);
  }

  function initialize(initialGame) {
    game = initialGame;
    defaults = Object.fromEntries(Object.entries(registeredValues()).map(([type, entries]) => [type, {...entries}]));
    try {
      const stored = window.AndroidGame ? AndroidGame.readProgress() : localStorage.getItem(key) ?? "";
      if (stored === null) throw Error("The saved progress could not be read.");
      if (stored === "") return "";
      const code = normalize(stored);
      lastWritten = stored;
      return code;
    } catch {
      blocked = true;
      return null;
    }
  }

  function write(code, replace = false) {
    if (blocked && !replace) return false;
    if (code === lastWritten && !blocked) return true;
    try {
      if (window.AndroidGame) {
        if (!AndroidGame.writeProgress(code)) return false;
      } else {
        localStorage.setItem(key, code);
      }
      blocked = false;
      lastWritten = code;
      return true;
    } catch {
      return false;
    }
  }

  function backup(currentGame) {
    currentGame.save();
    currentGame.getPlayer().save();
    return encode(registeredValues());
  }

  function newGame(mode) {
    return encode({...defaults, string: {...defaults.string, gameGameMode: mode}});
  }

  return {initialize, write, backup, normalize, newGame};
})();
