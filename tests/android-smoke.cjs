const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { appendFileSync, mkdirSync, writeFileSync } = require("node:fs");

const app = "io.github.narmanb.candybox2";
const hierarchyPath = "/data/local/tmp/candybox2-test.xml";
const apk = process.argv[2];
const checkControls = process.argv.includes("--controls");
const checkRotation = !process.argv.includes("--skip-rotation");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const adbName = process.env.ADB || "adb";
const adb = (...args) => execFileSync(adbName, args, {encoding: "utf8", timeout: 60000}).trim();
const launch = () => adb("shell", "am", "start", "-W", "-n", app + "/.GameActivity");
const readProgress = () => adb("shell", "run-as", app, "cat", "files/progress.txt");
const capture = () => execFileSync(adbName, ["exec-out", "screencap", "-p"], {timeout: 15000});

async function waitFor(description, condition, timeout = 30000) {
  const deadline = Date.now() + timeout;
  do {
    const value = condition();
    if (value) return value;
    await sleep(250);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for " + description);
}

function appHierarchy() {
  let result;
  try {
    result = adb("shell", "uiautomator", "dump", hierarchyPath);
  } catch (error) {
    // Android can briefly have no accessibility root while changing windows.
    if (/null root node|could not get idle state/i.test(error.stderr || error.stdout || "")) return null;
    throw error;
  }
  if (!result.includes(hierarchyPath)) return null;
  const xml = adb("shell", "cat", hierarchyPath);
  if (!xml.includes('package="' + app + '"')) return null;
  return [...xml.matchAll(/<node\b[^>]*>/g)].map(match => match[0]);
}

function elementBounds(nodes, label) {
  const target = nodes?.find(node =>
    ['text="' + label + '"', 'content-desc="' + label + '"'].some(attribute => node.includes(attribute)) &&
    node.includes('enabled="true"')
  );
  const bounds = target?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (!bounds) return null;
  const [, left, top, right, bottom] = bounds.map(Number);
  if (right <= left || bottom <= top) return null;
  return {x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2)};
}

async function tap(label) {
  const point = await waitFor("the " + label + " button", () => elementBounds(appHierarchy(), label));
  adb("shell", "input", "tap", String(point.x), String(point.y));
}

function countInSave(key) {
  let progress;
  try {
    progress = readProgress();
  } catch (error) {
    if (/No such file or directory/i.test(error.stderr || "")) return 0;
    throw error;
  }
  const match = new RegExp(key + "=(\\d+)(?:,|$)").exec(progress);
  return match ? Number(match[1]) : 0;
}

async function check() {
  assert.ok(apk, "Pass the debug APK path");
  assert.match(adb("get-serialno"), /^emulator-/, "This smoke test resets the app on a disposable emulator");
  await waitFor("Android to boot", () => adb("shell", "getprop", "sys.boot_completed") === "1", 180000);
  const api = adb("shell", "getprop", "ro.build.version.sdk");
  if (process.env.EXPECTED_API) assert.equal(api, process.env.EXPECTED_API);
  adb("shell", "cmd", "connectivity", "airplane-mode", "enable");
  adb("shell", "svc", "wifi", "disable");
  assert.equal(adb("shell", "settings", "get", "global", "airplane_mode_on"), "1");
  assert.match(adb("install", "-r", apk), /Success/);
  assert.match(adb("shell", "pm", "clear", app), /Success/);
  assert.match(launch(), /Status: ok/);

  await waitFor("offline candy production to reach the save file", () => countInSave("gameCandiesCurrent"));
  let eaten = 0;
  if (checkControls) {
    await tap("Eat all the candies");
    eaten = await waitFor("the eaten candy to persist", () => countInSave("gameCandiesEatenCurrent"));
    adb("shell", "settings", "put", "secure", "immersive_mode_confirmations", "confirmed");
    await tap("App options");
    await tap("Enter fullscreen");
    await tap("Exit fullscreen");
    await tap("App options");
    await waitFor("the options panel", () => elementBounds(appHierarchy(), "Close"));
    adb("shell", "input", "keyevent", "4");
    await waitFor("Android Back to close the options panel", () => {
      const nodes = appHierarchy();
      return elementBounds(nodes, "App options") && !elementBounds(nodes, "Close");
    });
  }

  adb("shell", "input", "keyevent", "3");
  await sleep(600);
  const savedCandies = countInSave("gameCandiesCurrent");
  const savedTotal = countInSave("gameCandiesAccumulated");
  adb("shell", "am", "force-stop", app);
  assert.match(adb("install", "-r", apk), /Success/);
  assert.match(launch(), /Status: ok/);
  assert.ok(countInSave("gameCandiesCurrent") >= savedCandies);
  assert.equal(countInSave("gameCandiesEatenCurrent"), eaten);
  const before = countInSave("gameCandiesAccumulated");
  assert.ok(before >= savedTotal);

  await waitFor("candy production to resume", () => countInSave("gameCandiesAccumulated") > before);
  console.log("API " + api + " APK passed offline launch, candy production, and save retention.");
  if (checkRotation) {
    adb("shell", "cmd", "window", "user-rotation", "lock", "1");
    try {
      await waitFor("landscape rotation", () => {
        const image = capture();
        return image.length > 24 && image.readUInt32BE(16) > image.readUInt32BE(20);
      });
      if (checkControls) {
        await waitFor("the game to be visible in landscape", () => elementBounds(appHierarchy(), "App options"));
      }
      mkdirSync("test-results", {recursive: true});
      writeFileSync("test-results/android-api-" + api + "-landscape.png", capture());
      console.log("Landscape rotation passed.");
    } finally {
      adb("shell", "cmd", "window", "user-rotation", "free");
    }
  }
  if (checkControls) console.log("Native touch, Android Back, and fullscreen entry and exit passed.");
}

check().catch(error => {
  console.error(error);
  let crashLog = "";
  try {
    crashLog = adb("logcat", "-d", "-b", "crash", "-t", "100");
    console.error(crashLog);
  } catch {
    // Preserve the test error if the emulator disconnected.
  }
  const systemDmaCrash = /Cmdline: (?:system_server|\/system\/bin\/surfaceflinger)[^\n]*\n(?:[^\n]*\n){0,8}[^\n]*hasReadColorBufferDma/.test(crashLog);
  if (process.argv.includes("--report-emulator-dma-crash") && systemDmaCrash && process.env.GITHUB_STEP_SUMMARY) {
    const note = "Android 17 emulator smoke check could not finish because the emulator's graphics driver crashed Android's system process.";
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, note + "\n");
    console.warn("::warning title=Android 17 emulator infrastructure::" + note);
    return;
  }
  if (process.env.GITHUB_ACTIONS) console.error("::error title=Android smoke check::" + error.message.replace(/\n/g, "%0A"));
  process.exitCode = 1;
});
