const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const { _android: android } = require("playwright");

const app = "io.github.narmanb.candybox2";
const apk = process.argv[2];
const adb = (...args) => execFileSync(process.env.ADB || "adb", args, {encoding: "utf8", timeout: 60000}).trim();
const launch = () => adb("shell", "am", "start", "-W", "-n", app + "/.GameActivity");
const readProgress = () => adb("shell", "run-as", app, "cat", "files/progress.txt");

const resource = '[data-resource="Candies"] strong';

async function connect(serial) {
  const deadline = Date.now() + 60000;
  let lastError;
  do {
    const devices = await android.devices();
    const device = devices.find(candidate => candidate.serial() === serial);
    assert.ok(device, "Playwright can see the selected Android emulator");
    try {
      const webView = await device.webView({pkg: app}, {timeout: 12000});
      const page = await webView.page();
      await page.locator(resource).waitFor({timeout: 12000});
      assert.equal(new URL(page.url()).hostname, "game.candybox2.invalid");
      return {device, page};
    } catch (error) {
      lastError = error;
      await device.close();
      // WebView can replace its initial DevTools target during the first navigation.
      if (!/closed|timeout/i.test(error.message)) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } while (Date.now() < deadline);
  throw lastError;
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
  const serial = adb("get-serialno");
  assert.match(serial, /^emulator-/, "This smoke test resets the app on a disposable emulator");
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

  let connection = await connect(serial);
  let page = connection.page;
  await tap(page, "Eat all the candies");
  const normalHeight = await page.evaluate(() => innerHeight);
  await tap(page, "App options");
  await tap(page, "Enter fullscreen");
  await page.waitForFunction(height => innerHeight > height, normalHeight);
  await tap(page, "Exit fullscreen");
  await page.waitForFunction(height => innerHeight === height, normalHeight);
  await tap(page, "App options");
  adb("shell", "input", "keyevent", "4");
  await page.locator("dialog").waitFor({state: "hidden"});

  const eaten = /gameCandiesEatenCurrent=(\d+)/.exec(readProgress())?.[1];
  assert.ok(Number(eaten) >= 1, "Eating candy is reflected in native persistent storage");
  adb("shell", "input", "keyevent", "3");
  await new Promise(resolve => setTimeout(resolve, 600));
  await connection.device.close();
  adb("shell", "am", "force-stop", app);
  adb("install", "-r", apk);
  launch();
  connection = await connect(serial);
  page = connection.page;
  assert.match(readProgress(), new RegExp("gameCandiesEatenCurrent=" + eaten + "(?:,|$)"));
  const before = await page.locator(resource).textContent();
  adb("shell", "cmd", "window", "user-rotation", "lock", "1");
  await page.waitForFunction(() => innerWidth > innerHeight, null, {timeout: 60000});
  assert.equal(await page.locator("#placeTitle").textContent(), "Candy Box");
  await page.waitForFunction(({resource, before}) => document.querySelector(resource).textContent !== before, {resource, before});
  mkdirSync("test-results", {recursive: true});
  const api = adb("shell", "getprop", "ro.build.version.sdk");
  await page.screenshot({path: "test-results/android-api-" + api + "-landscape.png"});
  await connection.device.close();
  adb("shell", "cmd", "window", "user-rotation", "free");
  console.log("API " + api + " APK installed and played offline; touch, immersive toggle, Back, rotation, and progress after force-stop and reinstall verified.");
}

check().catch(error => {
  console.error(error);
  try {
    console.error(adb("logcat", "-d", "-b", "crash", "-t", "60"));
  } catch {
    // Preserve the test error if the emulator has disconnected.
  }
  process.exit(1);
});
