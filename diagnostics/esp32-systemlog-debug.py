"""Capture runtime logs from hub-energy-01 over the encrypted ESPHome API."""

import asyncio
from datetime import datetime
import getpass
from pathlib import Path
import re
import sys
import warnings

from aioesphomeapi import APIClient, APIConnectionError, LogLevel

HOST = "192.168.1.3"
PORT = 6053
CAPTURE_SECONDS = 150
OUTPUT = Path("ESP32-SystemLog-Debug.txt")
ANSI_ESCAPE = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")


async def capture(key):
    """Subscribe for 150 seconds or report an early disconnect."""
    stopped = asyncio.Event()
    client = APIClient(HOST, PORT, password=None, noise_psk=key)

    async def on_stop(_expected):
        stopped.set()

    try:
        await asyncio.wait_for(client.connect(on_stop=on_stop, login=True), timeout=20)
        with OUTPUT.open("w", encoding="utf-8", buffering=1) as output:
            def on_log(entry):
                message = entry.message
                if isinstance(message, bytes):
                    message = message.decode("utf-8", errors="replace")
                message = ANSI_ESCAPE.sub("", message).replace(key, "[REDACTED]")
                timestamp = datetime.now().astimezone().isoformat(timespec="milliseconds")
                output.write(f"{timestamp} {message.rstrip()}\n")

            unsubscribe = client.subscribe_logs(
                on_log, log_level=LogLevel.LOG_LEVEL_DEBUG, dump_config=False
            )
            print(f"Capturing DEBUG logs for {CAPTURE_SECONDS} seconds in {OUTPUT.resolve()}")
            try:
                await asyncio.wait_for(stopped.wait(), timeout=CAPTURE_SECONDS)
            except asyncio.TimeoutError:
                return True
            finally:
                unsubscribe()
        return False
    finally:
        await client.disconnect()


def main():
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            key = getpass.getpass("ESPHome API encryption key: ").strip()
        if not key:
            print("An ESPHome API encryption key is required.", file=sys.stderr)
            return 1
        if not asyncio.run(capture(key)):
            print(f"ESP32 disconnected early. Partial capture: {OUTPUT}", file=sys.stderr)
            return 1
    except (getpass.GetPassWarning, EOFError):
        print("Open PowerShell or Command Prompt for hidden key entry.", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Capture cancelled. Any logs already saved remain in the output file.")
        return 130
    except (APIConnectionError, OSError, ValueError, asyncio.TimeoutError) as error:
        print(f"Capture failed ({type(error).__name__}).", file=sys.stderr)
        return 1
    print(f"Capture complete: {OUTPUT.resolve()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
