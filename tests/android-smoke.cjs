const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const { chromium } = require("playwright");

const app = "io.github.narmanb.candybox2";
const apk = process.argv[2];
const adb = (...args) => execFileSync(process.env.ADB || "adb", args, {encoding: "utf8", timeout: 60000}).trim();
const launch = () => adb("shell", "am", "start", "-W", "-n", app + "/.GameActivity");
const readProgress = () => adb("shell", "run-as", app, "cat", "files/progress.txt");

async function connect() {
  const pid = adb("shell", "pidof", app).split(" ")[0];
  const port = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid);
  const browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {timeout: 60000});
  const context = browser.contexts()[0];
  const page = context.pages()[0] || await context.waitForEvent("page");
  return {browser, page, port};
}

async function disconnect({browser, port}) {
  await browser.close();
  adb("forward", "--remove", "tcp:" + port);
}

async function tap(page, name) {
  const button = page.getByRole("button", {name, exact: true});
  await button.waitFor();
  const rect = await button.boundingBox();
  const session = await page.context().newCDPSession(page);
  const point = {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
  await session.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [point]});
  await session.send("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []});
  await session.detach();
}

async function check() {
  assert.ok(apk, "Pass the debug APK path");
  assert.match(adb("get-serialno"), /^emulator-/, "This smoke test resets the app on a disposable emulator");
  const bootDeadline = Date.now() + 180000;
  while (adb("shell", "getprop", "sys.boot_completed") !== "1") {
    if (Date.now() >= bootDeadline) throw Error("The Android emulator did not complete boot.");
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  adb("shell", "cmd", "connectivity", "airplane-mode", "enable");
  adb("shell", "svc", "wifi", "disable");
  assert.equal(adb("shell", "settings", "get", "global", "airplane_mode_on"), "1");
  adb("install", "-r", apk);
  adb("shell", "pm", "clear", app);
  launch();

  let connection = await connect();
  let page = connection.page;
  const resource = '[data-resource="Candies"] strong';
  await page.locator(resource).waitFor({timeout: 60000});
  assert.equal(new URL(page.url()).hostname, "game.candybox2.invalid");
  await tap(page, "Eat all the candies");
  await tap(page, "App options");
  await tap(page, "Enter fullscreen");
  await tap(page, "Exit fullscreen");
  await tap(page, "App options");
  adb("shell", "input", "keyevent", "4");
  await page.locator("dialog").waitFor({state: "hidden"});

  const eaten = /gameCandiesEatenCurrent=(\d+)/.exec(readProgress())?.[1];
  assert.ok(Number(eaten) >= 1, "Eating candy is reflected in native persistent storage");
  adb("shell", "input", "keyevent", "3");
  await new Promise(resolve => setTimeout(resolve, 600));
  await disconnect(connection);
  adb("shell", "am", "force-stop", app);
  adb("install", "-r", apk);
  launch();
  connection = await connect();
  page = connection.page;
  await page.locator(resource).waitFor();
  assert.match(readProgress(), new RegExp("gameCandiesEatenCurrent=" + eaten + "(?:,|$)"));
  const before = await page.locator(resource).textContent();
  adb("shell", "cmd", "window", "user-rotation", "lock", "1");
  await page.waitForFunction(() => innerWidth > innerHeight, null, {timeout: 60000});
  assert.equal(await page.locator("#placeTitle").textContent(), "Candy Box");
  await page.waitForFunction(({resource, before}) => document.querySelector(resource).textContent !== before, {resource, before});
  mkdirSync("test-results", {recursive: true});
  await page.screenshot({path: "test-results/android-landscape.png"});
  await disconnect(connection);
  adb("shell", "cmd", "window", "user-rotation", "free");
  console.log("APK installed and played offline; touch, immersive toggle, Back, rotation, and progress after force-stop and reinstall verified.");
}

check().catch(error => {
  console.error(error);
  process.exit(1);
});
