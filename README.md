# Candy Box 2 for Android

An unofficial, ad-free Android adaptation of David “aniwey” L.'s Candy Box 2. The APK bundles the game and its compiled assets locally. It starts offline on first launch and does not request Internet or device permissions.

## Install

Download the APK and source artifact from a successful [Android APK workflow run](https://github.com/narmanb/candybox2-android/actions/workflows/android.yml), extract it, and open `candybox2-android-debug.apk` on your phone. Android may ask you to allow installs from the app that opened the APK. With Android platform tools, use `adb install -r candybox2-android-debug.apk`.

The app ID is `io.github.narmanb.candybox2`. The first Android version is 1.0.0, version code 1, and uses game source version 1.2.3. Increment the version code with each distributable update. The minimum OS is Android 9 (API 28) with an up-to-date Android System WebView. The project compiles and targets Android 16 (API 36) and can be installed on newer Android versions, including Android 17 (API 37).

An update preserves local progress with the same app ID and signing key. Local debug builds use the developer's default Android debug key. CI debug keys can differ between runs and from local keys. Export a backup before changing signing keys. For a stable release, generate and retain a dedicated signing key privately, build `./android/gradlew -p android :app:assembleRelease`, then use Android Studio's signing wizard or Android Build Tools' `zipalign` followed by `apksigner`. Keep keystores and passwords outside the repository.

## Play

- Candy production and unlocks follow the browser game. The bottom navigation only shows unlocked tabs. Additional tabs appear under **More**.
- Tap the original ASCII hotspots or the larger scene actions. **Zoom ASCII** increases the fixed-width grid; **Fit ASCII** returns to the compact scale. Wide scenes scroll sideways inside the scene. The page, buttons, and menus reflow separately.
- **App options → Enter fullscreen** hides the system bars. **Exit fullscreen** and Android Back restore them. Android Back also closes dialogs and follows a scene's available **Back to** action when present.
- In the Hole, tap or hold **Left** and **Right**. In the Sea, tap or hold **Up** and **Down**. Galactic Wars uses **Up**, **Down**, and **Energy burst**. One finger can steer while another triggers the burst. The results screen offers **Continue**.
- Super RPG uses **Previous**, **Next**, and **Select**. The Computer has a **Return** button and an editable command field. Touch fields and lists handle riddles, equipment, settings, and cauldron inputs. Physical keyboard shortcuts remain available in gameplay.

The fork contains Galactic Wars, a spacecraft minigame, and Super RPG in the village arcade. It contains no separate airplane minigame. Ordinary quests game movement remains automatic, with touch equivalents for available spells, potions, jumps, and exits. Map and inventory details are exposed through scene actions. Hidden ASCII puzzle hotspots stay within their original scenes.

## Saves

**App options → Save and backups** is available from the start. The original Save unlock also provides access to the same panel. The app checkpoints every three seconds while active, after important actions, and on pause. **Save now** writes the current progress immediately. Android does not simulate elapsed time while closed or backgrounded. Active quests and arcade runs are transient, as in the browser game's save format.

**Export backup code** provides a selectable text code. Paste the complete code into the browser game's file-load field or **Import backup code** in this app. The import checks the code and asks for confirmation before replacing progress. Android maintains one continuous checkpoint. Use exported codes for extra slots and to move browser local-storage saves into Android. Fullscreen and ASCII zoom are device settings kept separately from game progress.

## Build and test

Install a JDK 21, Node.js 22 with npm, Python 3.12, and Android SDK command-line tools. With `ANDROID_HOME` pointing to the SDK, run the following commands from the repository root on Linux or macOS.

```sh
sdkmanager 'platforms;android-36' 'build-tools;36.0.0' 'platform-tools'
sdkmanager --licenses
./android/gradlew -p android :app:assembleDebug :app:lintDebug
```

The checked-in Gradle 8.13 wrapper verifies its distribution checksum. Android Gradle Plugin 8.11.1 builds `android/app/build/outputs/apk/debug/app-debug.apk`. Gradle installs the locked npm dependencies, regenerates the TypeScript content from ASCII art and translations, and bundles the current source output into the APK. Network access is required for the initial tool downloads during builds.

For the original browser page and automated game checks, run:

```sh
npm ci
npm run build:web
python3 scripts/build-web.py --android build/mobile
npx playwright install chromium
npm test
```

Serve the repository root with `python3 -m http.server 4173` to play the original desktop page at `http://localhost:4173`. The Android web shell is available at `http://localhost:4173/build/mobile/` for development. The regression suite uses disposable, source-based late-game setups. It sends touch events through the same screen controls used in the app.

The Android smoke test requires a disposable emulator. It clears app data to verify first launch, candy production, rotation, and save retention in airplane mode. CI uses `--skip-rotation` on Android 17 because the virtual GPU can crash during rotation. The Android 16 job checks rotation. Pass `--controls` after the APK path to also check Android touch, Back, and fullscreen through the emulator's accessibility service.

```sh
node tests/android-smoke.cjs android/app/build/outputs/apk/debug/app-debug.apk
```

## Architecture and attribution

The Android activity hosts a WebView at `https://game.candybox2.invalid`. An asset allowlist serves the APK's files on that origin. The manifest requests no network permissions, and the page policy confines scripts and resources to the local bundle. The narrow Java interface controls immersive mode, reads system text scaling, and stores a single save code with Android's atomic file writer. The game, quests, combat, ASCII renderer, and timing come from the existing TypeScript source.

- **Game code and Android adaptation** are distributed under GPL-3.0-or-later. The upstream JavaScript copyright and special exception are in [candybox2_sourceCodeLicense.txt](candybox2_sourceCodeLicense.txt). See the [GPL text](licenses/GPL-3.0.txt) and [upstream licensing page](source_code.html). Corresponding source is included alongside the APK artifact.
- **Original ASCII art** is CC BY-SA 3.0 Unported, with attribution in each original `@author` notice. The app bundles a generated per-file credit list and the [CC BY-SA 3.0 legal text](licenses/CC-BY-SA-3.0.txt). See the [upstream art guidance](ascii_art.html).
- **Translations** retain the credits in the game's Config page and the source language files. The bundled jQuery 1.9.1 runtime retains its [MIT license](licenses/jQuery-MIT.txt). The compiler and test runner are development dependencies. The Android candy icon is original to this adaptation.
