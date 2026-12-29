"""Build the Device Builder archive from a local checkout of the pinned upstream."""
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

REVISION = "aeb83c249c54bd10434fc01a78d9753d385c9d04"
UPSTREAM = "https://github.com/syssi/esphome-jk-bms"
ROOT = Path(__file__).resolve().parent
INSTALL_DIR = "hub-energy-01-system-log"
ARCHIVE = ROOT / "hub-energy-01-device-builder.zip"


def build(checkout):
    with tempfile.TemporaryDirectory() as work:
        staging = Path(work)
        pinned = subprocess.check_output(
            ["git", "-C", checkout, "archive", "--format=zip", REVISION, "components/jk_bms_ble", "LICENSE"]
        )
        source = staging / "upstream.zip"
        source.write_bytes(pinned)
        upstream = staging / "upstream"
        with zipfile.ZipFile(source) as bundle:
            bundle.extractall(upstream)
        patch = ROOT / "jk-bms-logbook.patch"
        subprocess.run(["git", "apply", "--check", str(patch)], cwd=upstream, check=True)
        subprocess.run(["git", "apply", str(patch)], cwd=upstream, check=True)

        component = upstream / "components" / "jk_bms_ble"
        payload = {
            f"syssi-jk-bms-{REVISION}/components/jk_bms_ble/{file.relative_to(component).as_posix()}": file.read_bytes()
            for file in component.rglob("*")
            if file.is_file()
        }
        payload[f"syssi-jk-bms-{REVISION}/LICENSE"] = (upstream / "LICENSE").read_bytes()
        payload["system-log.yaml"] = (ROOT / "system-log.yaml").read_bytes()
        patch_digest = hashlib.sha256(patch.read_bytes()).hexdigest()
        payload["UPSTREAM_REVISION"] = (
            f"Source: {UPSTREAM}\nRevision: {REVISION}\nPatch SHA-256: {patch_digest}\n"
            "ESPHome loads the patched local files from the revision-specific directory.\n"
        ).encode()
        payload["SHA256SUMS"] = "".join(
            f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(payload.items())
        ).encode()
        with zipfile.ZipFile(ARCHIVE, "w") as bundle:
            for name, data in sorted(payload.items()):
                entry = zipfile.ZipInfo(f"{INSTALL_DIR}/{name}")
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                bundle.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
    print(ARCHIVE)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(f"Usage: {Path(__file__).name} /path/to/syssi/esphome-jk-bms-checkout")
    build(str(Path(sys.argv[1]).resolve()))
