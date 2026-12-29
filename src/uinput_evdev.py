#!/usr/bin/env python3
"""Pure-stdlib Linux evdev reader and uinput writer (x86_64 / 64-bit Linux)."""

from __future__ import annotations

import errno
import fcntl
import glob
import os
import struct
import time
from dataclasses import dataclass
from typing import Dict, Iterable, List, Optional, Tuple

# Event types
EV_SYN = 0x00
EV_KEY = 0x01
EV_REL = 0x02
EV_ABS = 0x03
EV_MSC = 0x04

# Sync codes
SYN_REPORT = 0

# Key / Button codes
BTN_LEFT = 0x110
BTN_RIGHT = 0x111
BTN_MIDDLE = 0x112
BTN_TOOL_PEN = 0x140
BTN_TOOL_RUBBER = 0x141
BTN_TOUCH = 0x14A
BTN_STYLUS = 0x14B
BTN_STYLUS2 = 0x14C

# Absolute axis codes
ABS_X = 0x00
ABS_Y = 0x01
ABS_PRESSURE = 0x18
ABS_DISTANCE = 0x19
ABS_TILT_X = 0x1A
ABS_TILT_Y = 0x1B
ABS_MT_SLOT = 0x2F
ABS_MT_TOUCH_MAJOR = 0x30
ABS_MT_TOUCH_MINOR = 0x31
ABS_MT_POSITION_X = 0x35
ABS_MT_POSITION_Y = 0x36
ABS_MT_TRACKING_ID = 0x39

# Input properties
INPUT_PROP_POINTER = 0x00
INPUT_PROP_DIRECT = 0x01

# Bus types
BUS_USB = 0x03
BUS_VIRTUAL = 0x06

# Struct formats (64-bit Linux)
INPUT_EVENT_FMT = "llHHi"
INPUT_EVENT_SIZE = struct.calcsize(INPUT_EVENT_FMT)
ABSINFO_FMT = "6i"
ABSINFO_SIZE = struct.calcsize(ABSINFO_FMT)
UINPUT_SETUP_FMT = "HHHH80sI"
UINPUT_ABS_SETUP_FMT = "H2x6i"

# ioctl helpers
_IOC_NONE = 0
_IOC_WRITE = 1
_IOC_READ = 2


def _IOC(direction: int, ioc_type: str, nr: int, size: int) -> int:
    return (direction << 30) | (size << 16) | (ord(ioc_type) << 8) | nr


def _IO(ioc_type: str, nr: int) -> int:
    return _IOC(_IOC_NONE, ioc_type, nr, 0)


def _IOW(ioc_type: str, nr: int, size: int) -> int:
    return _IOC(_IOC_WRITE, ioc_type, nr, size)


def _IOR(ioc_type: str, nr: int, size: int) -> int:
    return _IOC(_IOC_READ, ioc_type, nr, size)


EVIOCGID = _IOR("E", 0x02, 8)
EVIOCGRAB = _IOW("E", 0x90, 4)


def EVIOCGNAME(length: int) -> int:
    return _IOR("E", 0x06, length)


def EVIOCGPROP(length: int) -> int:
    return _IOR("E", 0x09, length)


def EVIOCGBIT(ev_type: int, length: int) -> int:
    return _IOR("E", 0x20 + ev_type, length)


def EVIOCGABS(abs_code: int) -> int:
    return _IOR("E", 0x40 + abs_code, ABSINFO_SIZE)


UI_DEV_CREATE = _IO("U", 1)
UI_DEV_DESTROY = _IO("U", 2)
UI_DEV_SETUP = _IOW("U", 3, struct.calcsize(UINPUT_SETUP_FMT))
UI_ABS_SETUP = _IOW("U", 4, struct.calcsize(UINPUT_ABS_SETUP_FMT))
UI_SET_EVBIT = _IOW("U", 100, 4)
UI_SET_KEYBIT = _IOW("U", 101, 4)
UI_SET_ABSBIT = _IOW("U", 103, 4)
UI_SET_PROPBIT = _IOW("U", 110, 4)


@dataclass(frozen=True)
class AbsInfo:
    value: int = 0
    minimum: int = 0
    maximum: int = 0
    fuzz: int = 0
    flat: int = 0
    resolution: int = 0


def _bits_from_bytes(buf: bytes) -> List[int]:
    out: List[int] = []
    for byte_idx, byte_val in enumerate(buf):
        if byte_val:
            for bit in range(8):
                if byte_val & (1 << bit):
                    out.append(byte_idx * 8 + bit)
    return out


class EvdevDevice:
    """Thin stdlib wrapper around a Linux /dev/input/eventN device."""

    def __init__(self, path: str):
        self.path = path
        self.fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        self.grabbed = False
        self.name = self._query_name()
        self.ev_bits = self._query_bits(0, 8)
        self.key_bits = self._query_bits(EV_KEY, 96) if EV_KEY in self.ev_bits else []
        self.abs_bits = self._query_bits(EV_ABS, 16) if EV_ABS in self.ev_bits else []
        self.prop_bits = self._query_props()
        self.abs_info: Dict[int, AbsInfo] = {}
        for code in self.abs_bits:
            self.abs_info[code] = self._query_abs(code)

    def _query_name(self) -> str:
        buf = bytearray(256)
        fcntl.ioctl(self.fd, EVIOCGNAME(len(buf)), buf)
        return buf.split(b"\x00", 1)[0].decode("utf-8", "replace")

    def _query_bits(self, ev_type: int, size: int) -> List[int]:
        buf = bytearray(size)
        try:
            fcntl.ioctl(self.fd, EVIOCGBIT(ev_type, size), buf)
        except OSError:
            return []
        return _bits_from_bytes(bytes(buf))

    def _query_props(self) -> List[int]:
        buf = bytearray(8)
        try:
            fcntl.ioctl(self.fd, EVIOCGPROP(len(buf)), buf)
        except OSError:
            return []
        return _bits_from_bytes(bytes(buf))

    def _query_abs(self, code: int) -> AbsInfo:
        buf = bytearray(ABSINFO_SIZE)
        fcntl.ioctl(self.fd, EVIOCGABS(code), buf)
        return AbsInfo(*struct.unpack(ABSINFO_FMT, buf))

    def grab(self) -> None:
        if not self.grabbed:
            fcntl.ioctl(self.fd, EVIOCGRAB, 1)
            self.grabbed = True

    def ungrab(self) -> None:
        if self.grabbed:
            try:
                fcntl.ioctl(self.fd, EVIOCGRAB, 0)
            except OSError:
                pass
            self.grabbed = False

    def read_events(self) -> List[Tuple[int, int, int]]:
        """Read all currently available events as (ev_type, code, value)."""
        events: List[Tuple[int, int, int]] = []
        while True:
            try:
                data = os.read(self.fd, INPUT_EVENT_SIZE * 64)
            except BlockingIOError:
                break
            except OSError as exc:
                if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                    break
                raise
            if not data:
                break
            count = len(data) // INPUT_EVENT_SIZE
            for i in range(count):
                off = i * INPUT_EVENT_SIZE
                _sec, _usec, ev_type, code, value = struct.unpack_from(INPUT_EVENT_FMT, data, off)
                events.append((ev_type, code, value))
        return events

    def close(self) -> None:
        if self.fd >= 0:
            self.ungrab()
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = -1


class UinputDevice:
    """Thin stdlib wrapper around /dev/uinput."""

    def __init__(
        self,
        name: str,
        vendor: int,
        product: int,
        version: int = 1,
        bustype: int = BUS_USB,
        ev_bits: Iterable[int] = (),
        key_bits: Iterable[int] = (),
        abs_axes: Optional[Dict[int, AbsInfo]] = None,
        prop_bits: Iterable[int] = (),
    ):
        self.name = name
        self.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        self.created = False
        try:
            for bit in ev_bits:
                fcntl.ioctl(self.fd, UI_SET_EVBIT, bit)
            for bit in key_bits:
                fcntl.ioctl(self.fd, UI_SET_KEYBIT, bit)
            for bit in prop_bits:
                fcntl.ioctl(self.fd, UI_SET_PROPBIT, bit)
            if abs_axes:
                for code, info in abs_axes.items():
                    fcntl.ioctl(self.fd, UI_SET_ABSBIT, code)
                    payload = struct.pack(
                        UINPUT_ABS_SETUP_FMT,
                        code,
                        info.value,
                        info.minimum,
                        info.maximum,
                        info.fuzz,
                        info.flat,
                        info.resolution,
                    )
                    fcntl.ioctl(self.fd, UI_ABS_SETUP, payload)
            name_bytes = name.encode("utf-8")[:79].ljust(80, b"\x00")
            setup = struct.pack(
                UINPUT_SETUP_FMT,
                bustype,
                vendor,
                product,
                version,
                name_bytes,
                0,
            )
            fcntl.ioctl(self.fd, UI_DEV_SETUP, setup)
            fcntl.ioctl(self.fd, UI_DEV_CREATE)
            self.created = True
        except Exception:
            self.close()
            raise

    def emit(self, ev_type: int, code: int, value: int) -> None:
        now = time.time()
        sec = int(now)
        usec = int((now - sec) * 1_000_000)
        os.write(self.fd, struct.pack(INPUT_EVENT_FMT, sec, usec, ev_type, code, value))

    def emit_many(self, events: Iterable[Tuple[int, int, int]]) -> None:
        now = time.time()
        sec = int(now)
        usec = int((now - sec) * 1_000_000)
        buf = bytearray()
        for ev_type, code, value in events:
            buf.extend(struct.pack(INPUT_EVENT_FMT, sec, usec, ev_type, code, value))
        if buf:
            os.write(self.fd, buf)

    def close(self) -> None:
        if self.fd >= 0:
            if self.created:
                try:
                    fcntl.ioctl(self.fd, UI_DEV_DESTROY)
                except OSError:
                    pass
                self.created = False
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = -1


def find_stylus_device(preferred_name: str = "") -> Optional[EvdevDevice]:
    """Locate the physical stylus device, ignoring our own virtual devices."""
    fallback: Optional[EvdevDevice] = None
    for path in sorted(glob.glob("/dev/input/event*")):
        try:
            dev = EvdevDevice(path)
        except OSError:
            continue
        if dev.name.startswith("Pen Helper"):
            dev.close()
            continue
        if preferred_name and dev.name == preferred_name:
            if fallback is not None:
                fallback.close()
            return dev
        is_direct_stylus = (
            BTN_TOOL_PEN in dev.key_bits
            and ABS_X in dev.abs_bits
            and ABS_Y in dev.abs_bits
            and INPUT_PROP_DIRECT in dev.prop_bits
        )
        if is_direct_stylus and fallback is None:
            fallback = dev
        else:
            dev.close()
    return fallback
