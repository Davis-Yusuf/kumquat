# SPDX-License-Identifier: AGPL-3.0-or-later
"""The errors a conversion raises. convert.py hands them on to its callers."""


class Cancelled(Exception):
    def __init__(self, message="Cancelled"):
        super().__init__(message)


class ConversionError(Exception):
    """The message is in plain words and can be shown as it is."""


PASSWORD_TEXT = {
    "needed": "This file is password-protected",
    "wrong": "Wrong password",
    "unsupported": "This file's protection is not supported",
    "engine": "Opening protected files needs the Python package msoffcrypto, which is not installed",
}


class PasswordError(Exception):
    """kind: 'needed' (ask for one), 'wrong', 'unsupported' (a protection Kumquat cannot open) or 'engine' (what opens it is missing)."""

    def __init__(self, kind):
        super().__init__(PASSWORD_TEXT[kind])
        self.kind = kind
