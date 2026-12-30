# Linux Pen Helper

**Do more with a stylus on Linux:** scroll, select, copy and paste, erase by scribbling, type with on-screen keyboards, and write by hand in English or Arabic.

![Linux Pen Helper banner](docs/images/banner.png)

> **Compatibility:** Linux Pen Helper is built for Linux desktops running **GNOME 46 on Wayland**. It was tested on **Zorin OS 18.1**. Ubuntu 24.04 uses the same GNOME version but is **untested**. The installer uses **apt**. Other desktops, such as **KDE**, are not supported. See [Compatibility](#compatibility).

Installed services and commands use the short name `pen-helper`, for example `pen-helper-ctl`.

## Contents

- [The problem](#the-problem)
- [The solution](#the-solution)
- [Before and after](#before-and-after)
- [Architecture](#architecture)
- [Compatibility](#compatibility)
- [Install](#install)
- [Usage](#usage)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)
- [Tests](#tests)
- [Privacy](#privacy)
- [Uninstall](#uninstall)
- [License](#license)

## The problem

This project started with a Lenovo ThinkPad 11e Yoga Gen 6, a convertible laptop with a touchscreen and a stylus, running Zorin OS 18.1. The laptop was comfortable for browsing, but using the pen on it felt clumsy.

- **The pen behaved like a mouse.** Dragging across a page selected text instead of scrolling. Reading with the pen, or moving around a page while holding the laptop as a tablet, was awkward.
- **The same pen has two jobs.** In a browser, dragging should scroll. In a drawing or note-taking app, dragging should draw and keep pressure sensitivity. Switching by hand every time you change apps interrupts your work.
- **Editing text was difficult with the pen alone.** Selecting several words, copying them, and pasting into another field meant opening the full context menu. With a pen that has no eraser end, there was also no quick way to cross out text.
- **The on-screen keyboard was unreliable.** GNOME includes an on-screen keyboard, but it often did not appear when the pen tapped a text field, especially in Chrome's address bar and in Electron apps, which may not tell the desktop that a text field is focused.
- **A keyboard can get in the way.** An on-screen keyboard needs to stay open while you type a whole address, close when you finish, and avoid covering the field you are writing in. Typing in both English and Arabic adds another requirement.

The goal was to make all of this work across the desktop, without changing the rest of the system more than necessary and without syncing a browser extension to other computers.

## The solution

Linux Pen Helper combines four parts: a system service that translates pen input, a GNOME Shell extension that manages the desktop and its keyboard, a Chrome extension that adds editing tools to web pages, and a handwriting pad. Everything is set up by one installer.

### Scrolling and tapping across the desktop

In **Browse** mode, the service turns a pen drag into a virtual touchscreen drag, so pages scroll and pan as if you were using a finger. A quick tap remains a normal tap. The pen's side button is always a right-click in Browse mode. Outside Chrome, pressing and holding for half a second opens the application's normal right-click context menu.

### Automatic switching between Browse and Write

The GNOME extension reports the focused application. In **Auto** mode, Linux Pen Helper uses Browse mode for everyday apps and switches to **Write** mode for drawing and note-taking apps such as Rnote, Xournal++, Xournal, Krita, GIMP, Inkscape, Pinta, MyPaint, Lorien, Blender, Stylus Labs, and Sdraw, as well as its own handwriting pad. In Write mode, the pen passes through to the app with its pressure, tilt, side button, and eraser end. Mode changes wait until the current stroke ends.

You can override automatic switching from the **Pen Mode** menu in the top bar, the **Pen: Browse / Write** app, or the command line.

### Selecting and editing text in Chrome

These editing gestures work on **web pages in Google Chrome** while the Chrome extension is active:

- **Drag to select.** Start dragging sideways across text to select it. Once the selection starts, you can continue across several words and lines. The selection is made with pointer input, so it avoids the blue touch-selection handles. Releasing the pen shows a small **Copy** toolbar.
- **Long press on page text.** Hold for half a second to select the word under the pen and show **Copy**.
- **Long press in a text box.** An empty box shows **Paste**. If some text is selected, the toolbar shows **Copy**, **Cut**, and **Paste** for that selection. If the box contains text and nothing is selected, **Copy** and **Cut** act on the **whole text box**, so you can reuse something you typed or pasted without selecting it first. Whole-field Copy and Cut are not offered for password fields.
- **Double-tap to paste.** Two quick taps inside a text box show a **Paste** button. The taps still reach the page, so the browser's normal double-tap word selection keeps working.
- **Scratch to erase.** Quickly scribble back and forth over text inside an editable field. The service recognizes at least three horizontal direction changes within 2.2 seconds. In standard input fields and text areas, the deletion expands to whole words. In most web editors, Ctrl+Z undoes the deletion.

The Copy, Cut, and Paste toolbar does not take focus away from the field, and nothing is copied or pasted until you tap one of its buttons. Gesture signals travel through a local connection rather than simulated keyboard shortcuts, so they do not insert unwanted characters.

![Copy toolbar above selected text](docs/images/copy-toolbar.png)

![Copy, Cut, and Paste toolbar in a text box](docs/images/copy-paste-toolbar.png)

![Overview of pen gestures in Chrome](docs/images/gestures.png)

### System-wide on-screen keyboard

Tap a text field in a desktop app, and Linux Pen Helper opens GNOME's built-in on-screen keyboard. It detects fields through Wayland text input first, then falls back to AT-SPI, the Linux desktop accessibility interface, for apps that do not report text fields through Wayland. For some installed Electron apps, the installer also creates user-level launcher overrides that enable Wayland input-method support. Existing user launchers are left unchanged.

Chrome's address bar cannot run a web-page extension, so tapping the address-bar area opens this same GNOME keyboard. Inside Chrome web pages, the page keyboard described below takes over, and the GNOME extension suppresses its own keyboard to avoid showing two.

The system keyboard adds a toolbar with:

- **EN / عربي:** cycles through the input languages configured in GNOME.
- **Float / Dock:** switches between a full-width keyboard and a smaller floating one that you can drag by its toolbar.
- **Paste:** sends Ctrl+V to the focused field.
- **Pad:** opens the handwriting pad.
- **Minimize (—):** collapses the keyboard to a small **⌨ Keyboard** button, which restores it when tapped.
- **Close (✕):** closes the keyboard. GNOME's own down-arrow hide button also closes it.

The docked keyboard uses 38% of the screen height in landscape and 28% in portrait. It stays open while you type letters, because taps on the keyboard itself are not treated as outside taps. It closes on **Enter** or **Escape**, when you switch to another window, when the window closes, or when you tap away from the text field. The pen does not automatically open it for apps in Write mode.

### A dedicated keyboard for Chrome web pages

Tapping a text field, text area, or editable region on a web page opens a pen-friendly keyboard inside the page. It has **English**, **Arabic**, and **numbers and symbols** layouts, plus Shift, Backspace, Space, and Enter. Numbers always run from left to right, including on Arabic pages. Its toolbar also provides **Paste** and access to the handwriting pad.

- **Compact size:** the keyboard is designed to take at most about 40% of the page height.
- **Minimize / Maximize:** **Minimize** hides the keys and changes to **Maximize**, which brings them back.
- **Float / Dock:** **Float** turns it into a smaller keyboard that you can move by dragging its top bar. **Dock** returns it to the bottom of the page.
- **Visible text fields:** the page and its scrollable containers scroll the active field into view. If scrolling is not enough, for example with a chat box fixed to the bottom of the page, the extension temporarily moves the field or its fixed container upward. It restores the original position when the keyboard closes, is minimized, or changes layout.
- **Remembered preferences:** floating mode, minimized state, and floating position are saved in the site's local storage.

The keyboard closes when you press its Enter key, press Escape, use its close button, or move focus away from the field.

![Docked English and Arabic keyboard on a web page](docs/images/chrome-keyboard.png)

![Floating and movable keyboard on a web page](docs/images/chrome-keyboard-float.png)

### English and Arabic handwriting pad

**Pen Handwriting Pad** is a separate window for converting handwriting into typed text. Open it from the app list, the Pen Mode menu, or the **Pad** button on either keyboard.

Choose **EN** or **عربي** and write. Recognition starts shortly after you lift the pen, and you can pick from suggested alternatives. Scribbling over strokes in the pad erases overlapping strokes, and the pad also has Undo, Backspace, Clear, and Copy buttons. **Insert** pastes the text into the previous app, and **Insert + Enter** also presses Enter. By default, recognition uses Google Input Tools and falls back to local Tesseract OCR; **Offline** uses only Tesseract. See [Privacy](#privacy).

## Before and after

| Task                                | Before                                                                   | With Linux Pen Helper                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Drag the pen across a page          | Selects text, like a mouse                                               | Scrolls or pans, like a finger                                                                     |
| Tap                                 | Mouse-style click                                                        | Touch tap                                                                                          |
| Select several words in Chrome      | Mouse-style dragging or touch handles                                    | Start a sideways drag; Copy appears on release                                                     |
| Copy from a filled Chrome text box  | Select the text first                                                    | Long press, then copy the whole box or the selection                                               |
| Paste in Chrome                     | Open a context menu                                                      | Long press or double-tap in a text box, then tap Paste                                             |
| Correct a mistake without an eraser | Select and delete characters                                             | Scribble over editable text in Chrome or in the handwriting pad                                    |
| Type without a physical keyboard    | On-screen keyboard often missing, especially in Chrome and Electron apps | System keyboard for desktop apps and Chrome's address bar; dedicated keyboard for Chrome web pages |
| See a field behind the keyboard     | Keyboard may cover the field                                             | Scroll or temporarily lift the field in Chrome; float or minimize either keyboard                  |
| Switch to a drawing app             | Use the same pen behavior everywhere                                     | Auto mode switches to pressure-sensitive Write mode                                                |
| Handwrite a sentence                | Use a separate handwriting tool                                          | English and Arabic handwriting pad                                                                 |

## Architecture

```mermaid
flowchart TD
    Pen[Physical stylus] -->|evdev| Daemon[System service: pen-helper.service]
    Daemon -->|uinput virtual devices| Desktop[GNOME on Wayland and applications]
    Daemon -->|tap notifications| Gnome[GNOME Shell extension]
    Gnome -->|focused application| Watcher[User service: pen-helper-watcher]
    Watcher -->|Automatic mode| Daemon
    Watcher -->|editable-field detection| Gnome
    Gnome --> OSK[GNOME on-screen keyboard with toolbar]
    Daemon -->|gesture signals| Watcher
    Watcher <-->|authenticated localhost bridge 127.0.0.1:47891| Chrome[Chrome extension]
    Chrome --> Pages[Web-page keyboard and editing toolbar]
    Gnome --> Pad[Handwriting Pad]
    Chrome --> Pad
    Pad -->|insert through clipboard| Daemon
```

1. The **system service** runs as root, takes exclusive control of the detected stylus through Linux `evdev`, and creates virtual touch, stylus, pointer, and keyboard devices through `uinput`. If the stylus disconnects, the service looks for it again.
2. The **GNOME Shell extension** reports which app is focused, adds the top-bar menu, and controls the system keyboard.
3. The **user service** chooses the automatic mode, checks accessibility information after taps, and hosts the local bridge for Chrome.
4. The **Chrome extension** receives gesture signals from that bridge and displays the in-page keyboard and editing toolbar.
5. A separate pair of user services packages and serves the Chrome extension locally, only to this computer.

### Project layout

| Path                  | Contents                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`                | System service, gesture state machine, Linux input layer, user service, controls, handwriting pad, and shared config/protocol helpers |
| `gnome-extension/`    | GNOME Shell extension for focus tracking, mode menu, and system keyboard                                                              |
| `chrome-extension/`   | Chrome Manifest V3 extension                                                                                                          |
| `chrome-install/`     | Local Chrome extension packager, update server, and change watcher                                                                    |
| `systemd/`            | System and user service definitions                                                                                                   |
| `desktop/`            | Application launcher entries                                                                                                          |
| `tests/`              | Python unit tests and JavaScript simulation tests                                                                                     |
| `docs/DEVELOPMENT.md` | Architecture and the runtime-file, socket, and bridge protocols                                                                       |
| `get.sh`              | One-line installer that downloads and verifies the release package                                                                    |
| `docs/images/`        | Banner and screenshots rendered with sample content                                                                                   |

## Compatibility

| Environment                        | Status                                           |
| ---------------------------------- | ------------------------------------------------ |
| Linux with GNOME 46 on Wayland     | Designed target                                  |
| Zorin OS 18.1                      | Tested on a Lenovo ThinkPad 11e Yoga Gen 6       |
| Ubuntu 24.04 with GNOME on Wayland | Same GNOME 46 version, but untested              |
| Other GNOME versions               | Not declared as supported by the GNOME extension |
| KDE Plasma and other desktops      | Not supported                                    |
| X11 sessions                       | Not supported                                    |

Requirements:

- A Linux distribution with **GNOME 46 on Wayland**, systemd, and **apt**. The installer uses apt to install missing dependencies.
- A stylus that Linux exposes as a direct pen device. This project is primarily intended for touchscreen laptops and tablets with built-in pen input.
- Administrator rights, because the system service needs access to the stylus and `/dev/uinput`.
- Google Chrome for the web-page editing gestures and the in-page keyboard. The installer adds a local Chrome policy, which Chrome reads from `/etc/opt/chrome/policies/managed`.
- English and Arabic input sources added in GNOME settings if you want to switch the system keyboard between those languages.

## Install

### One-line install (recommended)

Open a terminal on the Linux computer and run this as your normal desktop user, not with `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash
```

If curl is not installed, use wget instead:

```bash
wget -qO- https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash
```

The script checks that the computer runs Linux with GNOME 46 on Wayland and uses apt, then downloads the [version 1.1.0 release package](https://github.com/markhosny/linux-pen-helper/releases/tag/v1.1.0) using curl (or wget, if needed). It checks the package's SHA-256 checksum (a fingerprint of the file) against the value stored in the script, extracts it to `~/.local/share/linux-pen-helper/linux-pen-helper-1.1.0/`, and runs the installer from there. The installer asks for administrator approval.

If the check stops the script but you are sure the computer is supported, you can skip that check:

```bash
curl -fsSL https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash -s -- --force
```

Or, with wget:

```bash
wget -qO- https://raw.githubusercontent.com/markhosny/linux-pen-helper/main/get.sh | bash -s -- --force
```

### Manual download

Download the release package and its checksum file with curl:

```bash
curl -fLO https://github.com/markhosny/linux-pen-helper/releases/download/v1.1.0/linux-pen-helper-1.1.0.tar.gz
curl -fLO https://github.com/markhosny/linux-pen-helper/releases/download/v1.1.0/linux-pen-helper-1.1.0.tar.gz.sha256
```

Or download both files with wget:

```bash
wget https://github.com/markhosny/linux-pen-helper/releases/download/v1.1.0/linux-pen-helper-1.1.0.tar.gz
wget https://github.com/markhosny/linux-pen-helper/releases/download/v1.1.0/linux-pen-helper-1.1.0.tar.gz.sha256
```

Then verify the package and install it:

```bash
sha256sum -c linux-pen-helper-1.1.0.tar.gz.sha256
tar -xzf linux-pen-helper-1.1.0.tar.gz
cd linux-pen-helper-1.1.0
./install.sh
```

The `sha256sum -c` line should print `linux-pen-helper-1.1.0.tar.gz: OK`. You can also download both files from the [Releases page](https://github.com/markhosny/linux-pen-helper/releases) in a browser.

### From a git clone

Download the repository and run the installer as your normal desktop user:

```bash
git clone https://github.com/markhosny/linux-pen-helper.git
cd linux-pen-helper
./install.sh
```

The installer asks for administrator approval. To install for a specific user instead:

```bash
sudo ./install.sh your-username
```

### After installation

These steps apply no matter which installation method you used:

1. Enable the on-screen keyboard in **Settings → Accessibility** if it is off. To enable it from a terminal:
   ```bash
   gsettings set org.gnome.desktop.a11y.applications screen-keyboard-enabled true
   ```
2. Log out and log back in so GNOME loads the extension.
3. Fully close and reopen Chrome so it installs the Chrome extension. If it does not appear, restart Chrome once more.

The installer detects the stylus automatically, installs the services, and creates a random local bridge token and a Chrome extension signing key on your computer. It does not change your screen-keyboard setting.

To choose a particular stylus, run `sudo systemctl edit pen-helper.service` and override the service command:

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/python3 /usr/local/libexec/pen-helper/pen_helper_daemon.py --group YOUR_PRIMARY_GROUP --device-name "YOUR STYLUS DEVICE NAME"
```

Then run `sudo systemctl restart pen-helper.service`.

## Usage

Use the **Pen Mode** menu in the top bar or open **Pen: Browse / Write**:

- **Auto:** Browse in most apps, Write in recognized drawing and note-taking apps.
- **Browse:** scrolling, tapping, and Chrome text editing.
- **Write:** direct pen input for drawing and handwriting.

From a terminal:

```bash
pen-helper-ctl status
pen-helper-ctl auto
pen-helper-ctl browse
pen-helper-ctl write
pen-helper-ctl toggle
pen-helper-ctl gui
```

| Pen action in Browse mode | Chrome web pages                                      | Other applications                                           |
| ------------------------- | ----------------------------------------------------- | ------------------------------------------------------------ |
| Tap                       | Click; opens the keyboard if it lands in a text field | Click; opens the system keyboard if a text field is detected |
| Drag vertically           | Scroll                                                | Scroll                                                       |
| Drag sideways             | Select text                                           | Scroll or pan                                                |
| Long press (0.5 s)        | Show Copy or the editing toolbar                      | Open the context menu                                        |
| Double-tap in a text box  | Show Paste                                            | Application's normal behavior                                |
| Quick sideways scribble   | Erase text in an editable field                       | Not available                                                |
| Side button               | Right-click                                           | Right-click                                                  |

To write by hand, place the cursor in a text field, open **Pen Handwriting Pad**, choose a language, write, and tap **Insert**.

## Known limitations

- The floating Copy/Cut/Paste toolbar, drag-to-select, double-tap Paste, and scratch-to-erase in text fields work **only on Chrome web pages**. In other applications, long press opens the normal context menu, and the system keyboard offers a **Paste** button. Scribbling also erases strokes inside the handwriting pad.
- Chrome's address bar and internal pages such as `chrome://settings` cannot use the in-page keyboard or editing toolbar. The address bar uses the system keyboard.
- The address bar is detected by a fixed region near the top of the Chrome window (24–108 pixels from the top). Custom browser layouts, unusual scaling, or fullscreen windows can affect this detection. Tapping other browser controls in that region may also open the keyboard.
- The in-page Chrome keyboard opens only for fields in the main page, not for fields inside embedded frames. Some custom web editors may behave differently, and the lifting behavior depends on the page's layout.
- Apps that expose neither Wayland text input nor accessibility information may not trigger the system keyboard. The installer adjusts launchers only for a short list of Electron apps installed in `/usr/share/applications`, and it does not overwrite existing user launchers.
- Pressing Enter closes both keyboards, including in multiline editors where Enter starts a new line.
- The system keyboard does not move desktop app fields out of its way. Use **Float** or **Minimize** if it covers a field.
- The system keyboard's language button cycles through all configured GNOME input sources. It cannot add a language that is not already configured.
- Online handwriting recognition depends on a third-party Google service. Offline recognition is less accurate, especially for Arabic.
- The handwriting pad replaces the clipboard contents when it inserts text.
- The service is designed for one desktop user. Tap notifications go to the first user runtime directory it finds.
- Multiple monitors and different stylus models have not been fully tested.
- On Wayland, installing or updating the GNOME extension requires logging out and back in.

## Troubleshooting

- **The keyboard does not appear:** check that the screen keyboard is enabled, log out and back in, and run `gnome-extensions info pen-helper-focus@pen-helper`.
- **Chrome still shows older behavior:** reload the tab or fully restart Chrome. Open tabs keep the previous content script until reloaded.
- **An Electron app does not open the keyboard:** completely quit the app and reopen it from its launcher so any launcher changes take effect.
- **Check the services:**
  ```bash
  systemctl status pen-helper.service
  systemctl --user status pen-helper-watcher.service pen-chrome-ext-server.service pen-chrome-ext-watch.service
  journalctl -u pen-helper.service -n 50
  pen-helper-ctl status
  ```

## Tests

The tests do not install the project or require a stylus. You need Python 3 and Node.js 18 or later. From the project folder:

```bash
./run-tests.sh
```

To run the full set, including the optional Chrome content-script tests, install the development dependency first:

```bash
npm install
npm test
```

Or run each suite separately:

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
node --test tests/test_gnome_keyboard.mjs
node --test tests/test_chrome_content.mjs
```

- The Python tests cover pen gestures, watcher and accessibility behavior, handwriting recognition, and the runtime-file and socket message formats. Online handwriting calls are mocked, so the suite does not need the network.
- `tests/test_gnome_keyboard.mjs` loads the GNOME extension modules against a simulated Shell environment and has no extra dependencies.
- `tests/test_chrome_content.mjs` needs **jsdom**. The combined runner skips this suite if jsdom is missing; all other suites still run.
- The combined runner also checks the JavaScript syntax and the syntax of the install, uninstall, and one-line installer scripts.
- `./run-lint.sh` runs Ruff, ESLint, Prettier, and ShellCheck after `npm install` and installing those tools.

## Privacy

- Pen gestures, mode switching, text-field detection, and clipboard actions are processed locally. The project has no analytics or telemetry.
- To recognize gestures and switch modes, the system service reads input from the stylus, and the user service reads the name of the focused application. Temporary coordination files are kept in runtime directories under `/run`.
- The Chrome extension requests access to web pages so it can find text fields and edit text, and clipboard permissions so it can copy and paste when you choose.
- The bridge on `127.0.0.1:47891` and the Chrome update server on `127.0.0.1:47892` listen only on the local computer. The bridge requires a random token and rejects requests whose Origin header is present and is not a Chrome extension. The token and signing key are generated during installation and stored in `~/.config/pen-helper/`; they are not included in this repository.
- **Online handwriting:** by default, the handwriting pad sends pen-stroke coordinates and timing to Google Input Tools (`https://inputtools.google.com`). Turn on **Offline** in the pad before writing to keep recognition on your computer using Tesseract.
- Installing the Chrome extension through a local policy can make Chrome display **Managed by your organization**. The policy is local to this computer, and the extension is not synced to other computers through your Chrome account.

## Uninstall

From the project folder:

```bash
./uninstall.sh
```

Or use the installed command:

```bash
pen-helper-uninstall
```

Then restart Chrome and log out and back in.

The uninstaller removes the services, installed programs, both extensions, the local Chrome policy, and the local token and signing key. It leaves system packages installed. It also leaves any Electron launcher overrides it created in `~/.local/share/applications/`. To remove one, check the file for `--enable-wayland-ime --wayland-text-input-version=3` and either remove those flags or delete that user copy to return to the system launcher.

## License

Released under the [MIT License](LICENSE).

Made by: Mark Hosny
