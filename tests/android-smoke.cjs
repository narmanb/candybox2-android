const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");

const app = "io.github.narmanb.candybox2";
const origin = "https://game.candybox2.invalid";
const resource = '[data-resource="Candies"] strong';
const apk = process.argv[2];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const adb = (...args) => execFileSync(process.env.ADB || "adb", args, {encoding: "utf8", timeout: 60000}).trim();
const launch = () => adb("shell", "am", "start", "-W", "-n", app + "/.GameActivity");
const readProgress = () => adb("shell", "run-as", app, "cat", "files/progress.txt");

async function waitFor(description, condition, timeout = 30000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await condition();
    if (value) return value;
    await sleep(250);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for " + description);
}

async function attach() {
  let port;
  let socket;
  const close = () => {
    socket?.close();
    if (port) adb("forward", "--remove", "tcp:" + port);
    port = null;
  };
  try {
    const url = await waitFor("the loaded game WebView", async () => {
      const pid = adb("shell", "pidof", app).split(" ")[0];
      if (!pid) return false;
      if (!port) port = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid);
      try {
        const response = await fetch("http://127.0.0.1:" + port + "/json/list", {signal: AbortSignal.timeout(1500)});
        const targets = await response.json();
        return targets.find(target => target.type === "page" && target.url.startsWith(origin + "/"))?.webSocketDebuggerUrl;
      } catch {
        close();
        return false;
      }
    });
    socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error("WebView debugger failed to connect")), 5000);
      socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, {once: true});
      socket.addEventListener("error", () => { clearTimeout(timeout); reject(Error("WebView debugger connection failed")); }, {once: true});
    });
    // Commands are sequential, so only one response is pending at any time.
    let id = 0;
    function send(method, params) {
      return new Promise((resolve, reject) => {
        const expected = ++id;
        const timeout = setTimeout(() => finish(Error("No WebView response for " + method)), 5000);
        const disconnected = () => finish(Error("WebView disconnected during " + method));
        function receive(event) {
          const message = JSON.parse(event.data);
          if (message.id !== expected) return;
          finish(message.error ? Error(message.error.message) : null, message.result);
        }
        function finish(error, result) {
          clearTimeout(timeout);
          socket.removeEventListener("message", receive);
          socket.removeEventListener("close", disconnected);
          if (error) reject(error);
          else resolve(result);
        }
        socket.addEventListener("message", receive);
        socket.addEventListener("close", disconnected);
        socket.send(JSON.stringify({id: expected, method, params}));
      });
    }
    async function evaluate(fn, arg) {
      const result = await send("Runtime.evaluate", {
        expression: "(" + fn + ")(" + (arg === undefined ? "" : JSON.stringify(arg)) + ")",
        returnByValue: true
      });
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    await waitFor("the candy counter", () => evaluate(selector => document.querySelector(selector)?.textContent, resource));
    return {send, evaluate, close};
  } catch (error) {
    close();
    throw error;
  }
}

async function tap(view, label) {
  const point = await waitFor("the " + label + " button", () => view.evaluate(name => {
    const button = [...document.querySelectorAll("button")].find(element =>
      element.textContent.trim() === name && !element.disabled &&
      element.getBoundingClientRect().width > 0);
    if (!button) return null;
    const rect = button.getBoundingClientRect();
    return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
  }, label));
  await view.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [point]});
  await view.send("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []});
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

  let view = await attach();
  try {
    await tap(view, "Eat all the candies");
    await tap(view, "App options");
    await tap(view, "Enter fullscreen");
    await tap(view, "Exit fullscreen");
    await tap(view, "App options");
    await waitFor("the options panel", () => view.evaluate(() => document.querySelector("dialog").open));
    adb("shell", "input", "keyevent", "4");
    await waitFor("Android Back to close the panel", () => view.evaluate(() => !document.querySelector("dialog").open));

    const eaten = await waitFor("the eaten candy to persist", () => {
      const count = /gameCandiesEatenCurrent=(\d+)/.exec(readProgress())?.[1];
      return Number(count) >= 1 && count;
    });
    adb("shell", "input", "keyevent", "3");
    await sleep(600);
    view.close();
    adb("shell", "am", "force-stop", app);
    assert.match(adb("install", "-r", apk), /Success/);
    assert.match(launch(), /Status: ok/);
    view = await attach();
    assert.match(readProgress(), new RegExp("gameCandiesEatenCurrent=" + eaten + "(?:,|$)"));

    const before = await view.evaluate(selector => document.querySelector(selector).textContent, resource);
    adb("shell", "cmd", "window", "user-rotation", "lock", "1");
    await waitFor("landscape rotation", () => view.evaluate(() => innerWidth > innerHeight));
    assert.equal(await view.evaluate(() => document.querySelector("#placeTitle").textContent), "Candy Box");
    await waitFor("candy production to resume", () => view.evaluate(
      ({resource, before}) => document.querySelector(resource).textContent !== before, {resource, before}
    ));
    mkdirSync("test-results", {recursive: true});
    const screenshot = execFileSync(process.env.ADB || "adb", ["exec-out", "screencap", "-p"], {timeout: 15000});
    writeFileSync("test-results/android-api-" + api + "-landscape.png", screenshot);
    console.log("API " + api + " APK installed and played offline; touch, fullscreen, Back, rotation, and save retention passed.");
  } finally {
    view.close();
    adb("shell", "cmd", "window", "user-rotation", "free");
  }
}

check().catch(error => {
  console.error(error);
  if (process.env.GITHUB_ACTIONS) console.error("::error title=Android smoke check::" + error.message.replace(/\n/g, "%0A"));
  try {
    console.error(adb("logcat", "-d", "-b", "crash", "-t", "60"));
  } catch {
    // Preserve the test error if the emulator disconnected.
  }
  process.exit(1);
});
