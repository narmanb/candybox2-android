const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { createServer } = require("node:http");
const { readFile, mkdir } = require("node:fs/promises");
const { extname, resolve, sep } = require("node:path");
const { chromium } = require("playwright");

const mime = {".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".txt": "text/plain"};
const fixture = [
  "number gameCandiesCurrent=200000", "number gameCandiesMax=200000",
  "number playerHp=1200", "number gameCandiesEatenCurrent=5000000", "number gameCandiesEatenMax=5000000",
  ...["statusBarUnlocked", "statusBarUnlockedSave", "statusBarUnlockedMap", "statusBarUnlockedInventory",
    "statusBarUnlockedCfg", "statusBarUnlockedHealthBar", "statusBarUnlockedTheComputer",
    "gridItemPossessedMainMap", "gridItemPossessedThirdHouseKey", "mainMapDoneDesert",
    "mainMapDoneCaveEntrance", "mainMapDoneForest", "eqItemWeaponGiantSpoonOfDoom"].map(key => "bool " + key + "=true"),
  "string gameWeaponSelected=eqItemWeaponGiantSpoonOfDoom"
].join(", ");

let browser;
let server;
let origin;

before(async () => {
  server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const mobile = url.pathname.startsWith("/android/");
    const root = resolve(mobile ? "build/mobile" : ".");
    const path = resolve(root, "." + (mobile ? url.pathname.slice(8) : url.pathname));
    if (!path.startsWith(root + sep)) return response.writeHead(403).end();
    try {
      const contents = await readFile(path);
      response.writeHead(200, {"Content-Type": mime[extname(path)] || "application/octet-stream"}).end(contents);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  await mkdir("test-results", {recursive: true});
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function mobile(t, code = "", viewport = {width: 412, height: 892}) {
  const context = await browser.newContext({viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  const remote = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (!request.url().startsWith(origin + "/")) remote.push(request.url());
  });
  t.after(() => {
    assert.deepEqual(errors, [], "no unhandled JavaScript errors");
    assert.deepEqual(remote, [], "no requests outside the local game origin");
  });
  await page.addInitScript(({code, origin}) => {
    if (location.origin !== origin) return;
    if (code && !sessionStorage.seeded) {
      localStorage.setItem("candybox2.progress.v1", code);
      sessionStorage.seeded = "yes";
    }
    // Observe the real game instance for assertions. This runs only in the test browser.
    let app;
    Object.defineProperty(window, "CandyAndroid", {
      get: () => app,
      set: value => {
        app = value;
        for (const [method, property] of [["setGame", "testedGame"], ["placeChanged", "testedPlace"]]) {
          const original = app[method];
          app[method] = object => {
            window[property] = object;
            original(object);
          };
        }
      }
    });
  }, {code, origin});
  const start = new Date("2026-01-01T00:00:00Z");
  await page.clock.install({time: start});
  await page.clock.pauseAt(new Date(start.getTime() + 5000));
  await page.goto(origin + "/android/index.html");
  await page.clock.runFor(50);
  assert.equal(await page.evaluate(() => window.testedPlace instanceof CandyBox), true);
  return page;
}

function tap(page, name) {
  return page.getByRole("button", {name, exact: typeof name === "string"}).tap();
}

async function tapAction(page, text) {
  await page.locator("#actions button").filter({hasText: text}).first().tap();
}

async function tapKey(page, selector) {
  const control = page.locator("#actions button").filter({visible: true});
  const keys = await control.evaluateAll(nodes => nodes.map(node => node.dataset.actionKey));
  const index = keys.findIndex(key => key.includes(selector));
  assert.notEqual(index, -1, "action missing: " + selector + " from " + keys.join(" | "));
  await control.nth(index).tap();
}

async function map(page) {
  await tap(page, "Map");
  await tapAction(page, /^Back to the map$/i);
}

async function touch(page) {
  const session = await page.context().newCDPSession(page);
  return {
    async point(name, id = 1) {
      const rect = await page.locator("#controls").getByRole("button", {name, exact: true}).boundingBox();
      assert.ok(rect, "control is visible: " + name);
      return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id};
    },
    async send(type, ...touchPoints) {
      await session.send("Input.dispatchTouchEvent", {type, touchPoints});
    }
  };
}

const position = page => page.evaluate(() => {
  const pos = testedGame.getPlayer().getGlobalPosition();
  return {x: pos.x, y: pos.y};
});

async function savePanel(page) {
  await tap(page, "App options");
  await tap(page, "Save and backups");
}

test("opening plays offline, unlocks by the original thresholds, and checkpoints on action", async t => {
  const page = await mobile(t);
  const visible = name => page.getByRole("button", {name}).count();
  const sweets = () => page.locator('[data-resource="Candies"] strong').innerText();
  await page.context().setOffline(true);
  assert.equal(await sweets(), "0");
  assert.equal(await visible("Map"), 0);
  assert.equal(await visible("Eat all the candies"), 0);
  await page.clock.runFor(1000);
  assert.equal(await sweets(), "1");
  await tap(page, "Eat all the candies");
  assert.equal(await sweets(), "0");
  // Advance the rest of the unlock test through the original one-second callback.
  await page.evaluate(() => {
    for (let tick = 0; tick < 10; tick++) testedGame.oneSecondMethod();
  });
  assert.equal(await sweets(), "10");
  assert.equal(await visible("Throw 10 candies"), 1);
  assert.equal(await visible(/Request a new feature/), 0);
  await page.evaluate(() => {
    for (let tick = 0; tick < 20; tick++) testedGame.oneSecondMethod();
  });
  await tap(page, /Request a new feature.*30 candies/);
  assert.equal(await sweets(), "0");
  assert.equal(await visible("Map"), 0);
  assert.equal(await page.locator("#gameNav button").count(), 1);
  const code = await page.evaluate(() => localStorage.getItem("candybox2.progress.v1"));
  assert.match(code, /statusBarUnlocked=true/);
  assert.match(code, /gameCandiesEatenCurrent=1/);
  await page.screenshot({path: "test-results/opening-phone.png"});
  await page.context().setOffline(false);
  await page.reload();
  assert.equal(await page.locator("#gameNav button").count(), 1);
});

test("browser and Android entry points exchange real backup codes and reject malformed imports", async t => {
  const page = await mobile(t, fixture);
  await savePanel(page);
  await tap(page, "Export backup code");
  const androidCode = await page.locator("dialog textarea").inputValue();
  assert.match(androidCode, /gameCandiesCurrent=200000/);
  await tap(page, "Close");
  await savePanel(page);
  await tap(page, "Import backup code");
  await page.locator("dialog textarea").fill("number gameCandiesCurrent=bogus");
  await tap(page, "Check code");
  assert.match(await page.getByRole("alert").innerText(), /invalid number/);
  assert.equal(await page.evaluate(() => localStorage.getItem("candybox2.progress.v1")), androidCode);

  const desktop = await browser.newPage();
  desktop.setDefaultTimeout(6000);
  t.after(() => desktop.close());
  await desktop.addInitScript(code => { window.androidCode = code; }, androidCode);
  await desktop.goto(origin + "/index.html");
  await desktop.waitForFunction(() => window.Main && document.querySelector("#statusBar").textContent.includes("candies"));
  await desktop.evaluate(() => Main.reloadEverythingFromFile(androidCode));
  assert.match(await desktop.locator("#statusBar").innerText(), /200[\s,]?000 candies/);
  await desktop.locator("#statusBar .asciiButton").filter({hasText: /^\s*SAVE\s*$/}).click();
  await desktop.locator(".saveFileSaveButton").click();
  const browserCode = await desktop.locator(".saveFileSaveTextarea").inputValue();
  assert.match(browserCode, /gameCandiesCurrent=20000\d/);
  await page.locator("dialog textarea").fill(browserCode);
  await tap(page, "Check code");
  await tap(page, "Replace progress");
  assert.equal(await page.locator("#placeTitle").innerText(), "Candy Box");

  await savePanel(page);
  await tap(page, "Start a new game");
  await tap(page, "Cancel");
  assert.match(await page.locator('[data-resource="Candies"] strong').innerText(), /^200,00\d$/);
  await tap(page, "Start a new game");
  await tap(page, "Replace progress");
  assert.equal(await page.locator('[data-resource="Candies"] strong').innerText(), "0");
});

test("Hole accepts short taps, reversals and holds, then awards a chest through the original exit", async t => {
  const page = await mobile(t, fixture);
  await map(page);
  await tapKey(page, "mapTheHoleButton");
  await tapKey(page, "outsideTheHoleButton");
  await page.clock.runFor(100);
  const finger = await touch(page);
  const left = await finger.point("← Left");
  const right = await finger.point("Right →");
  const start = await position(page);
  await finger.send("touchStart", left);
  await finger.send("touchEnd");
  await page.clock.runFor(100);
  assert.equal((await position(page)).x, start.x - 1);
  for (const point of [right, left, right]) {
    await finger.send("touchStart", point);
    await finger.send("touchEnd");
  }
  await page.clock.runFor(300);
  assert.equal((await position(page)).x, start.x);
  await finger.send("touchStart", right);
  await page.clock.runFor(350);
  assert.ok((await position(page)).x >= start.x + 3);
  await finger.send("touchCancel");
  const stopped = (await position(page)).x;
  await page.clock.runFor(300);
  assert.equal((await position(page)).x, stopped);

  // Start just outside the first chest's opening box so setup doesn't collect it.
  await page.evaluate(() => testedGame.getPlayer().setGlobalPosition(new Pos(34, 66)));
  await finger.send("touchStart", left);
  await page.clock.runFor(660);
  await finger.send("touchEnd");
  assert.equal(await page.evaluate(() => testedPlace.firstChestOpened), true);

  // Set up the final approach to the bottom of the Hole, leaving the win logic intact.
  await page.evaluate(() => testedGame.getPlayer().setGlobalPosition(new Pos(82, 131)));
  await finger.send("touchStart", left);
  await page.clock.runFor(1050);
  await finger.send("touchEnd");
  assert.equal(await page.evaluate(() => testedPlace.getQuestEndedAndWeWon()), true);
  assert.equal(await page.locator("#controls").isVisible(), false);
  await tapAction(page, /Exit the quest.*keep what you found/);
  assert.equal(await page.evaluate(() => Saving.loadBool("theHoleFirstChestFound")), true);
  assert.equal(await page.locator("#placeTitle").innerText(), "Map");
});

test("Sea controls cross the vertical axis, reach a sponge in combat, and retain it on exit", async t => {
  const page = await mobile(t, fixture, {width: 320, height: 680});
  await map(page);
  await tapKey(page, "mapPierButton");
  await tapAction(page, "Jump into the sea");
  const finger = await touch(page);
  const up = await finger.point("↑ Up");
  const down = await finger.point("↓ Down");
  const start = await position(page);
  await finger.send("touchStart", down);
  await page.clock.runFor(350);
  assert.ok((await position(page)).y >= start.y + 3);
  await finger.send("touchEnd");
  await finger.send("touchStart", up);
  await finger.send("touchEnd");
  await page.clock.runFor(100);
  const afterTap = await position(page);
  assert.ok(afterTap.y < start.y + 3 + 1);
  await page.clock.runFor(400);
  assert.equal((await position(page)).y, afterTap.y);

  // A real Sponge entity at the approach to an underwater ledge. The player still
  // has to swim to its level and let the equipped weapon hit it.
  await page.evaluate(() => {
    testedGame.getPlayer().setGlobalPosition(new Pos(0, 8));
    testedPlace.addEntity(new Sponge(testedPlace, new Pos(12, 19)));
  });
  await finger.send("touchStart", down);
  await page.clock.runFor(1000);
  await finger.send("touchEnd");
  await page.clock.runFor(1000);
  assert.equal(await page.evaluate(() => testedPlace.itemsFound.some(item => item.getSavingName() === "gridItemPossessedSponge")), true);
  await page.screenshot({path: "test-results/sea-small-phone.png"});
  await tapAction(page, /Exit the quest.*keep what you found/);
  assert.equal(await page.evaluate(() => Saving.loadBool("gridItemPossessedSponge")), true);
});

test("Galactic Wars accepts movement and burst together, then exits; Super RPG menu uses the same touch dock", async t => {
  const page = await mobile(t, fixture, {width: 880, height: 390});
  await tap(page, "Map");
  await tapKey(page, "mapVillageThirdHouseButton");
  assert.equal(await page.locator("#placeTitle").innerText(), "Arcade");
  assert.equal(await page.locator("#controls").isVisible(), false);
  await tap(page, "Insert 1,000 candies");
  await page.clock.runFor(5100);
  const finger = await touch(page);
  const up = await finger.point("↑ Up");
  const down = await finger.point("↓ Down");
  const burst = await finger.point("Energy burst", 2);
  const readShip = () => page.evaluate(() => ({
    y: testedPlace.gameRunning.shipYPosition,
    power: testedPlace.gameRunning.power
  }));
  const start = await readShip();
  await finger.send("touchStart", down);
  await page.clock.runFor(110);
  await finger.send("touchStart", down, burst);
  await page.clock.runFor(55);
  const moving = await readShip();
  assert.ok(moving.y > start.y, "ship moves during the hold");
  assert.ok(moving.power < 10, "the second finger triggers one burst");
  await finger.send("touchEnd");
  await finger.send("touchStart", up);
  await finger.send("touchEnd");
  await page.clock.runFor(100);
  const afterTap = await readShip();
  assert.equal(afterTap.y, moving.y - 1);
  await page.clock.runFor(100);
  assert.equal((await readShip()).y, afterTap.y);

  // Put a disposable run one collision away from the ordinary results screen.
  await page.evaluate(() => {
    const arcade = testedPlace.gameRunning;
    arcade.hp = 1;
    arcade.asteroids = [new Pos(4, arcade.shipYPosition + 1)];
  });
  await page.clock.runFor(350);
  await tap(page, "Continue");
  await page.clock.runFor(120);
  assert.equal(await page.locator("#controls").isVisible(), false);

  await tap(page, "Insert 10 candies");
  await page.clock.runFor(4300);
  await tap(page, "↓ Next");
  await tap(page, "Select");
  await page.clock.runFor(200);
  assert.equal(await page.evaluate(() => testedPlace.gameRunning), null);
  await page.screenshot({path: "test-results/arcade-landscape.png"});
});

test("computer uses a software input field, and display and lifecycle controls preserve the scene", async t => {
  const page = await mobile(t, fixture);
  await tap(page, "More");
  await tap(page, "Computer");
  await tap(page, "Computer power");
  await tap(page, "Return");
  await page.getByRole("textbox", {name: "Computer command"}).fill("help");
  await tap(page, "Send");
  assert.match(await page.locator("#mainContent").innerText(), /help/i);
  await tap(page, "App options");
  await tap(page, "Enter fullscreen");
  assert.equal(await page.locator("#exitFullscreen").isVisible(), true);
  await tap(page, "Exit fullscreen");
  assert.equal(await page.locator("#exitFullscreen").isVisible(), false);
  assert.equal(await page.locator("#placeTitle").innerText(), "Computer");
  const before = await page.locator('[data-resource="Candies"] strong').innerText();
  await page.evaluate(() => CandyAndroid.setForeground(false));
  await page.clock.fastForward(60000);
  assert.equal(await page.locator('[data-resource="Candies"] strong').innerText(), before);
  await page.evaluate(() => CandyAndroid.setForeground(true));
  await page.clock.runFor(1000);
  assert.notEqual(await page.locator('[data-resource="Candies"] strong').innerText(), before);
});

test("desktop retains the opening controls and physical keyboard hotkeys", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(origin + "/index.html");
  await page.locator(".candyBoxEatCandiesButton").waitFor();
  await page.keyboard.press("e");
  assert.match(await page.locator("#mainContent").innerText(), /eaten 1 candy/i);
});
