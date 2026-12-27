window.CandyAndroid = (() => {
  const byId = id => document.getElementById(id);
  const scene = byId("mainContent");
  const sceneScroll = byId("sceneScroll");
  const panel = byId("appPanel");
  const panelContent = byId("panelContent");
  const controls = byId("controls");
  const actionTray = byId("actions");
  const fields = byId("fields");
  const nav = byId("gameNav");
  const play = byId("play");
  const activePointers = new Map();
  const pendingTaps = [];
  const directions = new Set(["left", "right", "up", "down"]);
  const descriptors = {
    left: ["← Left", "left"], right: ["Right →", "right"],
    up: ["↑ Up", "up"], down: ["↓ Down", "down"],
    previous: ["↑ Previous", "up"], next: ["↓ Next", "down"],
    select: ["Select", "space"], burst: ["Energy burst", "space"],
    continue: ["Continue", "space"], terminalReturn: ["Return", "enter"]
  };
  const actionLabels = {
    thirdHouseInsert10CandiesButton: "Insert 10 candies",
    thirdHouseInsert1000CandiesButton: "Insert 1,000 candies",
    theComputerOnButton: "Computer power"
  };
  const candyCosts = {
    ".candyBoxEatCandiesButton": 1,
    ".candyBoxThrowCandiesButton": 10,
    ".candyBoxRequestStatusBarUnlockedButton": 30,
    ".candyBoxRequestStatusBarUnlockedCfgButton": 5,
    ".candyBoxRequestStatusBarUnlockedSaveButton": 5,
    ".candyBoxRequestStatusBarUnlockedHealthBarButton": 5,
    ".candyBoxRequestStatusBarUnlockedMapButton": 10,
    ".thirdHouseInsert10CandiesButton": 10,
    ".thirdHouseInsert1000CandiesButton": 1000
  };
  const tabNames = ["Candy Box", "Inventory", "Map", "Farm", "Cauldron", "Inside the Box",
    "Computer", "Arena", "Save", "Config"];
  const titles = {
    MainMap: "Map", TheHole: "The Hole", TheSea: "The Sea", Cfg: "Configuration",
    ThirdHouse: "Arcade", TheComputer: "Computer", InsideYourBox: "Inside the Box"
  };
  let game;
  let place;
  let booted = false;
  let foreground = true;
  let pausedByPanel = false;
  let fullscreen = false;
  let zoomed = preference("zoom") === "true";
  let columns = 0;
  let manualPanUntil = 0;
  let controlSignature = "";
  let actionSignature = "";
  let fieldSignature = "";
  let statusSignature = "";
  let activeDirections = new Set();
  let sceneActions = new Map();
  let sceneFields = new Map();
  let noticeTimeout;
  let saveScheduled = false;
  let saveWarning = false;
  let resizeRequest;
  const numberFormat = new Intl.NumberFormat("en", {maximumSignificantDigits: 10});
  let dialogBack = null;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, action, className) {
    const node = element("button", label, className);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  function words(text) {
    return text.replace(/([a-z\d])([A-Z])/g, "$1 $2");
  }

  function preference(key, value) {
    try {
      const name = "candybox2.settings." + key;
      if (value !== undefined) localStorage.setItem(name, String(value));
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  }

  function notify(text) {
    clearTimeout(noticeTimeout);
    byId("notice").replaceChildren(element("span", text));
    noticeTimeout = setTimeout(() => byId("notice").replaceChildren(), 3000);
  }

  function panelView(title, body, back = null) {
    clearInput();
    pausedByPanel = true;
    dialogBack = back;
    byId("panelTitle").textContent = title;
    panelContent.replaceChildren(...body);
    if (!panel.open) panel.showModal();
    byId("closePanel").focus();
  }

  function closePanel() {
    if (panel.open) panel.close();
    pausedByPanel = false;
    dialogBack = null;
  }

  byId("closePanel").addEventListener("click", closePanel);
  panel.addEventListener("close", () => {
    if (!panel.open) pausedByPanel = false;
  });
  panel.addEventListener("cancel", event => {
    event.preventDefault();
    if (dialogBack) dialogBack();
    else closePanel();
  });

  function showOptions() {
    panelView("App options", [
      button(fullscreen ? "Exit fullscreen" : "Enter fullscreen", () => {
        setFullscreen(!fullscreen);
        closePanel();
      }),
      button("Save and backups", showSaves),
      button("Credits and licenses", showCredits)
    ]);
  }

  function showCredits() {
    const source = "https://github.com/narmanb/candybox2-android/tree/codex/android-port";
    panelView("Credits and licenses", [
      element("p", "Unofficial Android adaptation of Candy Box 2 by David “aniwey” L. Game code is GPL-3.0-or-later. ASCII art is CC BY-SA 3.0. jQuery 1.9.1 is MIT licensed."),
      labelForCode("Corresponding source", source, true),
      ...[
        ["ASCII artist credits", "ASCII-Credits.txt"],
        ["GNU General Public License", "GPL-3.0.txt"],
        ["CC BY-SA 3.0 license", "CC-BY-SA-3.0.txt"],
        ["jQuery MIT license", "jQuery-MIT.txt"]
      ].map(([title, path]) => button(title, async () => {
        const response = await fetch("licenses/" + path);
        if (response.ok) panelView(title, [element("pre", await response.text())], showCredits);
      }))
    ], showOptions);
  }

  function labelForCode(label, code, readOnly) {
    const node = element("label", label);
    const text = document.createElement("textarea");
    text.value = code;
    text.readOnly = readOnly;
    text.className = "noHotkeys";
    text.spellcheck = false;
    text.autocapitalize = "off";
    node.append(text);
    return node;
  }

  function showSaves() {
    panelView("Save and backups", [
      element("p", "Progress saves on this device. Keep a backup code to restore it on another device or in the browser game."),
      button("Save now", () => notify(checkpoint() ? "Progress saved." : "Progress could not be saved."), "primary"),
      button("Export backup code", showExport),
      button("Import backup code", showImport),
      button("Start a new game", () => confirmReset("normal"))
    ], showOptions);
  }

  function showExport() {
    const label = labelForCode("Backup code", CandyProgress.backup(game), true);
    const text = label.querySelector("textarea");
    panelView("Export backup", [
      element("p", "Copy the entire code and keep it somewhere safe."),
      label,
      button("Copy code", async () => {
        text.focus();
        text.select();
        text.setSelectionRange(0, text.value.length);
        try {
          if (navigator.clipboard) {
            await navigator.clipboard.writeText(text.value);
            notify("Backup code copied.");
          } else if (document.execCommand("copy")) {
            notify("Backup code copied.");
          }
        } catch {
          // The selected text remains available through Android's Copy action.
        }
      }, "primary")
    ], showSaves);
  }

  function showImport() {
    const label = labelForCode("Paste a Candy Box 2 save code", "", false);
    const text = label.querySelector("textarea");
    const error = element("p");
    error.setAttribute("role", "alert");
    text.maxLength = 160000;
    panelView("Import backup", [
      label,
      error,
      button("Check code", () => {
        try {
          const code = CandyProgress.normalize(text.value);
          confirmReplacement("Restore this backup?", "The backup will replace the current progress on this device.", code, showImport);
        } catch (problem) {
          error.textContent = problem.message;
        }
      }, "primary")
    ], showSaves);
  }

  function confirmReplacement(title, message, code, back) {
    panelView(title, [
      element("p", message),
      button("Replace progress", () => {
        if (!CandyProgress.write(code, true)) {
          notify("Could not write the save. Your current progress is still open.");
          return;
        }
        saveWarning = false;
        Main.reloadEverythingFromFile(code);
        closePanel();
        notify("Progress saved.");
      }, "primary"),
      button("Cancel", back)
    ], back);
  }

  function confirmReset(mode) {
    confirmReplacement(
      mode === "hard" ? "Start hard mode?" : "Start a new game?",
      "This replaces the current game on this device. Export a backup first if you want to keep it.",
      CandyProgress.newGame(mode), showSaves
    );
  }

  function setFullscreen(enabled, fromSystem = false) {
    fullscreen = enabled;
    byId("exitFullscreen").hidden = !enabled;
    preference("fullscreen", enabled);
    if (window.AndroidGame) AndroidGame.fullscreen(enabled);
    else if (!fromSystem) {
      if (enabled && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => setFullscreen(false, true));
      } else if (!enabled && document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    }
  }

  byId("options").addEventListener("click", showOptions);
  byId("exitFullscreen").addEventListener("click", () => setFullscreen(false));
  document.addEventListener("fullscreenchange", () => {
    if (!window.AndroidGame) setFullscreen(Boolean(document.fullscreenElement), true);
  });

  function checkpoint() {
    if (!booted) return false;
    return CandyProgress.write(CandyProgress.backup(game));
  }

  function scheduleCheckpoint() {
    if (!booted || saveScheduled) return;
    saveScheduled = true;
    queueMicrotask(() => {
      saveScheduled = false;
      checkpoint();
    });
  }

  function readInitialProgress(initialGame) {
    const code = CandyProgress.initialize(initialGame);
    saveWarning = code === null;
    return code;
  }

  function setGame(newGame) {
    booted = false;
    statusSignature = "";
    game = newGame;
    clearInput();
  }

  function gameReady() {
    booted = true;
    if (saveWarning) notify("Saved progress could not be opened. Use App options to restore a backup.");
    else checkpoint();
    if (window.AndroidGame && preference("fullscreen") === "true") setFullscreen(true);
  }

  function isActive() {
    return foreground && !document.hidden && !pausedByPanel;
  }

  function setForeground(active) {
    foreground = active;
    if (!active) {
      clearInput();
      checkpoint();
    }
  }

  setInterval(() => {
    if (isActive()) checkpoint();
  }, 3000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearInput();
      checkpoint();
    }
  });
  window.addEventListener("pagehide", () => {
    clearInput();
    checkpoint();
  });
  window.addEventListener("blur", clearInput);

  function updateTextScale() {
    const scale = window.AndroidGame ? AndroidGame.textScale() : 1;
    document.documentElement.style.fontSize = (Math.max(.85, Math.min(2, scale)) * 100) + "%";
    scheduleFit();
  }

  function setInvertedColors(enabled) {
    document.documentElement.toggleAttribute("data-inverted", enabled);
  }

  function connectAction(selector, action) {
    for (const target of document.querySelectorAll(selector)) {
      target.dataset.action = selector;
      if (!target.classList.contains("asciiNinjaButton") && !target.closest("#aroundStatusBar")) {
        target.setAttribute("role", "button");
        target.tabIndex = 0;
      }
      target.addEventListener("click", event => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        action();
        scheduleCheckpoint();
      });
      target.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        target.click();
      });
    }
  }

  function describeAction(selector, comment) {
    const label = document.querySelector(comment)?.textContent.trim();
    if (!label) return;
    for (const target of document.querySelectorAll(selector)) target.dataset.actionLabel = label;
  }

  function connectTooltip(selector, tooltip) {
    const text = document.querySelector(tooltip)?.textContent.trim();
    if (!text) return;
    for (const target of document.querySelectorAll(selector)) {
      target.dataset.tooltip = selector;
      target.dataset.tooltipText = text;
      if (!target.dataset.action) {
        target.setAttribute("role", "button");
        target.tabIndex = 0;
        target.addEventListener("click", () => panelView("Details", [element("p", text)]));
        target.addEventListener("keydown", event => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            target.click();
          }
        });
      }
    }
  }

  function connectField(selector, answer) {
    const target = document.querySelector(selector);
    if (target) target.dataset.field = answer ? "answer" : "value";
  }

  function actionLabel(selector, target) {
    const id = selector.split(",")[0].trim().replace(/^[.#]/, "");
    const label = target.dataset.actionLabel || actionLabels[id];
    if (label) return label;
    const text = target.textContent.trim().replace(/\s+/g, " ");
    if (target.classList.contains("asciiRealButton") || /^[\p{L}\s][\p{L}\p{N}\s'’.,!?()-]{2,}$/u.test(text)) {
      return text;
    }
    const group = id.match(/(?:Button|Click)$/) ? id.replace(/(?:Button|Click)$/, "") : id;
    const prefix = place?.constructor.name || "";
    const plain = group.toLowerCase().startsWith(prefix.toLowerCase()) && group.length > prefix.length
      ? group.slice(prefix.length) : group;
    const result = words(plain.replace(/^(mapVillage|map)(?=[A-Z])/, "")).trim();
    return result ? result[0].toUpperCase() + result.slice(1) : text;
  }

  function sceneLink(anchor, event) {
    const href = anchor.getAttribute("href");
    if (href.endsWith("?gamemode=hard")) {
      event.preventDefault();
      confirmReset("hard");
    } else {
      event.preventDefault();
      showCredits();
    }
  }

  function renderActions() {
    const next = new Map();
    for (const target of scene.querySelectorAll("[data-action]")) {
      if (target.matches(".asciiNinjaButton, .aroundComment, [class*='thirdHouseUpButton'], [class*='thirdHouseDownButton'], [class*='thirdHouseSpaceButton']")) continue;
      const key = target.dataset.action;
      if (next.has(key)) continue;
      const label = actionLabel(key, target);
      if (label) next.set(key, {label, run: () => target.click()});
    }
    for (const target of scene.querySelectorAll("[data-tooltip]")) {
      if (target.dataset.action) continue;
      const key = target.dataset.tooltip;
      if (next.has(key)) continue;
      const text = target.dataset.tooltipText;
      let label = text.split(/\s*[:\n]\s*/)[0];
      if (label.length > 48) label = "Details: " + label.slice(0, 42).trimEnd() + "…";
      next.set(key, {label, run: () => panelView("Details", [element("p", text)])});
    }
    for (const anchor of scene.querySelectorAll("a[href]")) {
      const href = anchor.getAttribute("href");
      const key = "link:" + href;
      const label = href.endsWith("?gamemode=hard") ? "Start hard mode" : anchor.textContent.trim();
      const run = () => anchor.click();
      anchor.removeAttribute("target");
      anchor.addEventListener("click", event => sceneLink(anchor, event));
      next.set(key, {label, run});
    }
    sceneActions = next;
    const signature = JSON.stringify([...next].map(([key, action]) => [key, action.label]));
    if (signature !== actionSignature) {
      actionSignature = signature;
      actionTray.replaceChildren(...[...next].map(([key, action], index) => {
        const node = button(action.label, () => sceneActions.get(key)?.run(), index === 0 ? "primary" : "");
        node.dataset.actionKey = key;
        return node;
      }));
      actionTray.hidden = !next.size;
    }
    updateCandyActions(game);
  }

  function updateCandyActions(current) {
    for (const node of actionTray.children) {
      const cost = candyCosts[node.dataset.actionKey];
      if (cost) node.disabled = current.getCandies().getCurrent() < cost;
    }
  }

  function fieldLabel(target) {
    if (target.dataset.field === "answer") return "Answer";
    const key = target.id || [...target.classList].find(name => !/^ascii|^noHotkeys/.test(name)) || "value";
    const suffix = key.replace(/^cfg|^inventory|^cauldron/, "").replace(/(?:List|Checkbox|Input)$/, "");
    return suffix ? words(suffix[0].toUpperCase() + suffix.slice(1)) : "Value";
  }

  function renderFields() {
    const next = new Map();
    for (const target of scene.querySelectorAll("select, input")) {
      const label = fieldLabel(target);
      const key = target.id || target.className;
      next.set(key, {target, label});
    }
    sceneFields = next;
    const signature = JSON.stringify([...next].map(([key, {target}]) => [
      key, target.type, target.tagName, target.tagName === "SELECT" ? target.innerHTML : ""
    ]));
    if (signature !== fieldSignature) {
      fieldSignature = signature;
      fields.replaceChildren();
      for (const [key, {target, label}] of next) {
        const copy = target.cloneNode(true);
        copy.removeAttribute("id");
        copy.removeAttribute("style");
        copy.removeAttribute("class");
        copy.removeAttribute("data-field");
        copy.autocomplete = "off";
        copy.className = "noHotkeys";
        if (copy.tagName === "SELECT") {
          for (const option of copy.options) option.removeAttribute("id");
        }
        const labelBox = element("label");
        labelBox.append(element("span", label), copy);
        const change = () => {
          const field = sceneFields.get(key)?.target;
          if (!field) return;
          if (field.tagName === "SELECT") field.selectedIndex = copy.selectedIndex;
          else if (field.type === "checkbox") field.checked = copy.checked;
          else {
            if (!copy.value.trim()) return;
            field.value = copy.value;
          }
          field.dispatchEvent(new Event("change", {bubbles: true}));
          if (field.dataset.field === "answer") copy.value = "";
          scheduleCheckpoint();
        };
        if (target.type === "text") {
          const form = element("form");
          form.append(labelBox, button(target.dataset.field === "answer" ? "Submit answer" : "Apply", change));
          form.addEventListener("submit", event => {
            event.preventDefault();
            change();
          });
          copy.enterKeyHint = "done";
          fields.append(form);
        } else {
          copy.addEventListener("change", change);
          fields.append(labelBox);
        }
        copy.dataset.fieldKey = key;
      }
      fields.hidden = !next.size;
    }
    for (const copy of fields.querySelectorAll("[data-field-key]")) {
      const original = next.get(copy.dataset.fieldKey).target;
      if (document.activeElement === copy && original.type === "text") continue;
      if (original.tagName === "SELECT") copy.selectedIndex = original.selectedIndex;
      else if (original.type === "checkbox") copy.checked = original.checked;
      else copy.value = original.value;
    }
  }

  function initialCandyBox(area) {
    const plain = place instanceof CandyBox &&
      !Saving.loadBool("lonelyHouseTakeTheBoxDone") &&
      !Saving.loadBool("gridItemPossessedTalkingCandy") && game.getCandiesThrown().getCurrent() === 0;
    byId("candyIntro").hidden = !plain;
    byId("scenePanel").hidden = plain;
    byId("sceneZoom").hidden = plain;
    if (plain) {
      const notes = [];
      for (let row = 0; row < area.getHeight(); row++) {
        const line = area.getLine(row).trim();
        if (line) notes.push(element("p", line));
      }
      byId("candyNotes").replaceChildren(...notes);
    }
  }

  function placeChanged(next) {
    if (place === next) return;
    place = next;
    clearInput();
    actionSignature = "";
    fieldSignature = "";
    play.scrollTop = 0;
    sceneScroll.scrollLeft = 0;
    manualPanUntil = 0;
    const name = next.constructor.name;
    byId("placeTitle").textContent = titles[name] || words(name);
    play.classList.toggle("quest", next instanceof Quest);
    scheduleCheckpoint();
  }

  function renderPlace(current, area) {
    if (place !== current) placeChanged(current);
    renderControls(current.getTouchControls());
    renderFields();
    renderActions();
    initialCandyBox(area);
    // Count cells in the visible grid; character widths stay equal at every zoom.
    columns = area.getWidth();
    scheduleFit();
  }

  function scheduleFit() {
    if (resizeRequest) return;
    resizeRequest = requestAnimationFrame(() => {
      resizeRequest = null;
      if (byId("scenePanel").hidden) return;
      const available = sceneScroll.clientWidth - 16;
      const font = zoomed ? 15 : Math.min(15, Math.max(8, Math.floor(available / (columns * .601))));
      scene.style.setProperty("--scene-font", font + "px");
      const canPan = sceneScroll.scrollWidth > sceneScroll.clientWidth + 1;
      byId("sceneHint").hidden = !canPan;
      if (canPan && !zoomed && place instanceof Quest && !place.getQuestEnded() && performance.now() > manualPanUntil) {
        const playerColumn = game.getPlayer().getGlobalPosition().x + place.getGlobalDrawingOffset().x
          + place.getRealQuestPosition().x;
        const x = 8 + playerColumn * font * .601;
        const left = sceneScroll.scrollLeft;
        if (x < left + available * .22 || x > left + available * .78) {
          sceneScroll.scrollLeft = x - available / 2;
        }
      }
      byId("sceneZoom").textContent = zoomed ? "Fit ASCII" : "Zoom ASCII";
      byId("sceneZoom").setAttribute("aria-pressed", String(zoomed));
    });
  }

  byId("sceneZoom").addEventListener("click", () => {
    zoomed = !zoomed;
    preference("zoom", zoomed);
    if (!zoomed) sceneScroll.scrollLeft = 0;
    scheduleFit();
  });
  sceneScroll.addEventListener("pointerdown", () => {
    manualPanUntil = performance.now() + 3000;
  });
  new ResizeObserver(scheduleFit).observe(play);

  function renderStatus(current, status) {
    const resources = [
      ["Candies", current.getCandies()],
      ["Lollipops", current.getLollipops()],
      ["Chocolate bars", current.getChocolateBars()],
      ["Pains au chocolat", current.getPainsAuChocolat()]
    ].filter(([, resource], index) => index === 0 || resource.getMax() > 0);
    const resourceRoot = byId("resources");
    const unlocked = Saving.loadBool("statusBarUnlocked");
    const corner = document.querySelector("#statusBar .statusBarCornerButton");
    const cornerRoot = byId("brandCorner");
    if (unlocked && corner && !cornerRoot.querySelector(".corner")) {
      const node = button(corner.textContent.trim() || "+", () => {
        document.querySelector("#statusBar .statusBarCornerButton")?.click();
      }, "corner");
      node.setAttribute("aria-label", "Status frame corner");
      cornerRoot.replaceChildren(node);
    }
    const cornerButton = cornerRoot.querySelector(".corner");
    if (cornerButton) {
      if (!unlocked) {
        const mark = element("span", "◇");
        mark.setAttribute("aria-hidden", "true");
        cornerRoot.replaceChildren(mark);
      }
      else cornerButton.textContent = corner?.textContent.trim() || "+";
    }
    const values = resources.map(([name, resource]) => [name, numberFormat.format(resource.getCurrent())]);
    if (Saving.loadBool("statusBarUnlockedHealthBar") && current.getPlayer()) {
      values.push(["Health", current.getPlayer().getHp() + "/" + current.getPlayer().getMaxHp()]);
    }
    for (const chip of resourceRoot.querySelectorAll(".resource")) {
      if (!values.some(([name]) => name === chip.dataset.resource)) chip.remove();
    }
    for (const [name, value] of values) {
      let chip = [...resourceRoot.children].find(node => node.dataset.resource === name);
      if (!chip) {
        chip = element("span", "", name === "Health" ? "resource health" : "resource");
        chip.dataset.resource = name;
        chip.append(element("span", name), element("strong"));
        resourceRoot.append(chip);
      }
      const strong = chip.querySelector("strong");
      if (strong.textContent !== value) strong.textContent = value;
    }
    updateCandyActions(current);
    renderNavigation(status);
  }

  function renderNavigation(status) {
    const tabs = status.getTabs();
    const selected = status.getSelectedTabIndex();
    const signature = tabs.map(tab => tab.getType()).join(",") + ":" + selected;
    if (signature === statusSignature) return;
    statusSignature = signature;
    const tabButton = (tab, index) => {
      const type = tab.getType();
      const node = button(tabNames[type], () => {
        closePanel();
        if (type === StatusBarTabType.SAVE) showSaves();
        else if (index !== selected) tab.clicked();
      });
      if (index === selected && type !== StatusBarTabType.SAVE) node.setAttribute("aria-current", "page");
      return node;
    };
    const visible = tabs.length > 4 ? tabs.slice(0, 3) : tabs;
    const buttons = visible.map(tabButton);
    if (visible.length < tabs.length) {
      const extra = button("More", () => panelView("Game navigation",
        tabs.slice(visible.length).map((tab, index) => tabButton(tab, index + visible.length))
      ));
      extra.setAttribute("aria-haspopup", "dialog");
      if (selected >= visible.length) extra.setAttribute("aria-current", "page");
      buttons.push(extra);
    }
    nav.replaceChildren(...buttons);
    nav.hidden = !tabs.length;
  }

  function clearInput() {
    const pointers = [...activePointers];
    activePointers.clear();
    pendingTaps.length = 0;
    activeDirections.clear();
    for (const [id, value] of pointers) {
      delete value.node.dataset.held;
      if (value.node.hasPointerCapture(id)) value.node.releasePointerCapture(id);
    }
    if (window.Keyboard) Keyboard.clearPressed();
  }

  function releasePointer(event, asTap) {
    const input = activePointers.get(event.pointerId);
    if (!input) return;
    activePointers.delete(event.pointerId);
    if (asTap && directions.has(input.control) && !input.sampled && pendingTaps.length < 6) {
      pendingTaps.push(input.key);
    }
    if (!asTap) {
      pendingTaps.length = 0;
      activeDirections.delete(input.key);
    }
    if (![...activePointers.values()].some(other => other.node === input.node)) delete input.node.dataset.held;
  }

  function directionPressed(key) {
    return activeDirections.has(key);
  }

  function inputTick() {
    activeDirections = new Set();
    const tap = pendingTaps.shift();
    const now = performance.now();
    const movement = [];
    for (const input of activePointers.values()) {
      if (directions.has(input.control)) movement.push(input);
      else if ((input.control === "previous" || input.control === "next") && input.repeatAt <= now) {
        invoke(input.key);
        input.repeatAt = now + 100;
      }
    }
    if (tap) activeDirections.add(tap);
    else {
      for (const input of movement) {
        input.sampled = true;
        activeDirections.add(input.key);
      }
    }
  }

  function invoke(key) {
    Keyboard.invoke(key);
    if (key === "space" || key === "enter") scheduleCheckpoint();
  }

  function controlButton(control) {
    const [label, key] = descriptors[control];
    const node = button(label, event => {
      // A pointer press already delivered the input; zero-detail clicks come from accessibility or a keyboard.
      if (event.detail !== 0) return;
      if (directions.has(control)) {
        if (pendingTaps.length < 6) pendingTaps.push(key);
      } else invoke(key);
    });
    node.dataset.control = control;
    node.addEventListener("pointerdown", event => {
      if (event.button !== 0 || activePointers.has(event.pointerId)) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      node.dataset.held = "";
      activePointers.set(event.pointerId, {
        node, key, control, sampled: false, repeatAt: performance.now() + 360
      });
      if (!directions.has(control)) invoke(key);
    });
    node.addEventListener("pointerup", event => releasePointer(event, true));
    node.addEventListener("pointercancel", event => releasePointer(event, false));
    node.addEventListener("lostpointercapture", event => releasePointer(event, false));
    node.addEventListener("contextmenu", event => event.preventDefault());
    return node;
  }

  function terminalForm() {
    const form = element("form");
    const input = document.createElement("input");
    input.placeholder = "Command";
    input.setAttribute("aria-label", "Computer command");
    input.className = "noHotkeys";
    input.autocapitalize = "none";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.enterKeyHint = "send";
    input.maxLength = 100;
    const send = () => {
      place.submitTouchCommand(input.value.toLowerCase().replace(/[^a-z0-9 ]/g, ""));
      input.value = "";
      scheduleCheckpoint();
    };
    form.append(input, button("Send", send));
    form.addEventListener("submit", event => {
      event.preventDefault();
      send();
    });
    return form;
  }

  function renderControls(keys) {
    const signature = keys.join(",");
    if (signature === controlSignature) return;
    controlSignature = signature;
    clearInput();
    controls.replaceChildren(...keys.map(key => key === "terminalCommand" ? terminalForm() : controlButton(key)));
    controls.hidden = !keys.length;
  }

  function back() {
    if (panel.open) {
      if (dialogBack) dialogBack();
      else closePanel();
      return true;
    }
    if (fullscreen) {
      setFullscreen(false);
      return true;
    }
    const action = [...sceneActions.values()].find(item => /^back to\b/i.test(item.label));
    if (action) {
      action.run();
      return true;
    }
    checkpoint();
    return false;
  }

  updateTextScale();
  return {
    readInitialProgress, setGame, gameReady, isActive, setForeground, setInvertedColors,
    updateTextScale, scheduleCheckpoint, connectAction, describeAction, connectTooltip,
    connectField, renderStatus, renderPlace, placeChanged, inputTick, directionPressed,
    clearInput, back, showSaves
  };
})();
