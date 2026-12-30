#!/usr/bin/env python3
"""Run the installer's Chrome packing step in a temporary home directory."""

import importlib.util
import io
import json
import os
import struct
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(importlib.util.find_spec("cryptography"), "cryptography is required for Chrome packing")
class TestChromePack(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.state = self.home / ".config/pen-helper/chrome-ext/state.json"
        self.state.parent.mkdir(parents=True)
        (self.home / ".config/pen-helper/bridge-token").write_text("test-token")
        self.env = dict(os.environ, HOME=str(self.home), PYTHONDONTWRITEBYTECODE="1", SRC_DIR=str(ROOT))

    def install(self):
        text = (ROOT / "install.sh").read_text()
        start = text.index('echo "[6/8]')
        end = text.index("install -d -m 0755 /etc/opt/chrome/policies/managed")
        setup = r"""
set -euo pipefail
TARGET_HOME="$HOME"
CHROME_SOURCE_DIRNAME="Documents/Pen-Chrome-Helper"
TOKEN_PATH="$HOME/.config/pen-helper/bridge-token"
TARGET_USER=test
TARGET_GROUP=test
install() {
    command mkdir -p -- "$TARGET_HOME/$CHROME_SOURCE_DIRNAME" "$INSTALLER_DIR"
}
install_owned() {
    cp "$2" "$3"
    chmod "$1" "$3"
}
chown() { :; }
as_user() {
    bash -c "$*"
}
"""
        result = subprocess.run(
            ["bash", "-c", setup + text[start:end]],
            env=self.env,
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return self.packed_version()

    def packed_version(self):
        published = self.state.parent / "published"
        data = (published / "pen-helper.crx").read_bytes()
        self.assertEqual(data[:4], b"Cr24")
        header_size = struct.unpack("<I", data[8:12])[0]
        with zipfile.ZipFile(io.BytesIO(data[12 + header_size :])) as archive:
            version = json.loads(archive.read("manifest.json"))["version"]
        xml = ET.parse(published / "updates.xml")
        update = xml.find(".//{http://www.google.com/update2/response}updatecheck")
        self.assertEqual(update.attrib["version"], version)
        self.assertEqual(json.loads(self.state.read_text())["version"], version)
        manifest = self.home / "Documents/Pen-Chrome-Helper/manifest.json"
        self.assertEqual(json.loads(manifest.read_text())["version"], version)
        return version

    def watch_pack(self):
        packer = self.home / ".local/share/pen-helper-installer/chrome-install/pen-chrome-ext-pack"
        subprocess.run(["python3", str(packer), "--bump"], env=self.env, check=True, capture_output=True)
        return self.packed_version()

    def test_fresh_install_and_reinstall(self):
        self.assertEqual(self.install(), "1.1.0")
        self.assertEqual(self.install(), "1.1.1")
        self.assertEqual(self.watch_pack(), "1.1.1")
        self.assertEqual(self.install(), "1.1.2")

    def test_numeric_upgrade_comparison(self):
        cases = [
            ("1.0.10", "1.1.0"),
            ("1.0.99", "1.1.0"),
            ("1.1.0", "1.1.1"),
            ("1.1.9", "1.1.10"),
            ("1.2.3", "1.2.4"),
            ("2.0.0", "2.0.1"),
        ]
        for existing, expected in cases:
            with self.subTest(existing=existing):
                self.state.write_text(json.dumps({"version": existing, "digest": "previous"}))
                self.assertEqual(self.install(), expected)

    def test_watcher_bumps_changed_content(self):
        self.install()
        content = self.home / "Documents/Pen-Chrome-Helper/content.js"
        with content.open("a") as f:
            f.write("\n// Local change\n")
        self.assertEqual(self.watch_pack(), "1.1.1")
