"""Testează decodorul JK modificat cu cadrul upstream și valorile furnizate pentru HUB."""
import pathlib
import subprocess
import sys
import tempfile


def between(source, first, after):
    return source[source.index(first):source.index(after, source.index(first))]


def main(upstream):
    cpp = (upstream / "components/jk_bms_ble/jk_bms_ble.cpp").read_text()
    header = (upstream / "components/jk_bms_ble/jk_bms_ble.h").read_text()
    fixture = upstream / "tests/components/jk_bms_ble/frames_logbook.h"
    structs = between(header, "  struct HubLogEntry", "#ifdef USE_ESP32")
    state = between(header, "  static constexpr uint32_t HUB_LOGBOOK_TIMEOUT_MS", "#endif")
    accessors = between(header, "  bool request_hub_logbook", "#endif")
    request = between(cpp, "bool JkBmsBle::request_hub_logbook", "bool JkBmsBle::request_frame_")
    decoder = between(cpp, "void JkBmsBle::decode_logbook_", "// Software 11.x")
    harness = f"""
#include <algorithm>
#include <array>
#include <cassert>
#include <cstdint>
#include <optional>
#include <vector>
#include "{fixture}"
#define USE_ESP32
#define ESP_LOGI(...)
static constexpr uint8_t COMMAND_LOGBOOK = 0xA1;
static const char *LOGBOOK_CODES[256] = {{}};
static void log_hex_chunked(int, const uint8_t *, size_t) {{}}
static constexpr int TAG = 0;
static uint32_t ticks = 0;
static uint32_t millis() {{ return ticks; }}
namespace espbt {{ enum class ClientState {{ ESTABLISHED }}; }}
struct Parent {{
  uint64_t address;
  uint64_t get_address() const {{ return address; }}
}};
struct JkBmsBle {{
{structs}
{accessors}
{state}
  Parent parent;
  Parent *parent_ = &parent;
  bool status_notification_received_ = true;
  bool can_send = true;
  struct Queue {{
    bool busy = false;
    std::optional<uint32_t> next_deadline(uint32_t) const {{
      return busy ? std::optional<uint32_t>(100) : std::nullopt;
    }}
  }} command_queue_;
  espbt::ClientState node_state = espbt::ClientState::ESTABLISHED;
  bool request_frame_(uint8_t code) {{ assert(code == 0xA1); return can_send; }}
  void decode_logbook_(const std::vector<uint8_t> &data);
}};
{request}
{decoder}
"""
    cases = r"""
static void put32(std::vector<uint8_t> &frame, size_t off, uint32_t value) {
  for (size_t byte = 0; byte < 4; ++byte) frame[off + byte] = value >> (byte * 8);
}
static uint32_t seconds(uint32_t d, uint32_t h, uint32_t m, uint32_t s) {
  return 86400 * d + 3600 * h + 60 * m + s;
}
static void put(std::vector<uint8_t> &frame, size_t i, uint32_t time, uint8_t code) {
  put32(frame, 11 + i * 5, time);
  frame[15 + i * 5] = code;
}
int main() {
  constexpr uint64_t one = 0xC8478CEAF2A4ULL, two = 0xC8478CEAF375ULL;
  JkBmsBle a, b;
  a.parent.address = one;
  b.parent.address = two;
  assert(!a.request_hub_logbook(two));
  a.command_queue_.busy = true;
  assert(!a.request_hub_logbook(one));
  a.command_queue_.busy = false;
  assert(a.request_hub_logbook(one));
  assert(!a.request_hub_logbook(one));
  a.decode_logbook_(esphome::jk_bms_ble::testing::LOGBOOK_JK02_32S);
  assert(a.hub_logbook()->size == 4 && a.hub_logbook()->entries[0].code == 1);

  std::vector<uint8_t> first(300), second(300);
  put32(first, 6, 7418);
  put32(second, 6, 103);
  for (size_t i = 0; i < 37; ++i) put(first, i, 100 + i, 1);
  for (size_t i = 0; i < 50; ++i) put(second, i, 4294967295U - i, 255);
  put(first, 0, seconds(172, 2, 8, 14), 0x64);
  put(first, 1, seconds(172, 2, 9, 35), 0x12);
  put(first, 2, seconds(172, 2, 9, 42), 0x64);
  put(second, 3, seconds(497, 8, 33, 58), 0x23);
  put(second, 4, seconds(497, 8, 34, 58), 0x24);
  assert(a.request_hub_logbook(one));
  // An unattended frame from the other BMS cannot complete the first request.
  b.decode_logbook_(second);
  assert(b.hub_logbook() == nullptr && a.hub_logbook_pending());
  a.decode_logbook_(first);
  assert(a.hub_logbook()->reported_count == 7418 && a.hub_logbook()->size == 37);
  assert(a.hub_logbook()->entries[2].elapsed_seconds == seconds(172, 2, 9, 42));
  assert(b.request_hub_logbook(two));
  b.decode_logbook_(second);
  assert(b.hub_logbook()->reported_count == 103 && b.hub_logbook()->size == 50);
  assert(b.hub_logbook()->entries[4].code == 0x24);
  assert(b.hub_logbook()->entries[0].elapsed_seconds == UINT32_MAX);
  assert(a.hub_logbook()->size == 37);

  assert(a.request_hub_logbook(one));
  a.decode_logbook_(std::vector<uint8_t>(10));
  assert(a.hub_logbook_pending() && a.hub_logbook() == nullptr);
  ticks += 8000;
  a.decode_logbook_(first);
  assert(!a.hub_logbook_pending() && a.hub_logbook() == nullptr);
  assert(a.request_hub_logbook(one));
  std::vector<uint8_t> empty(300);
  a.decode_logbook_(empty);
  assert(a.hub_logbook()->reported_count == 0 && a.hub_logbook()->size == 0);
  assert(a.request_hub_logbook(one));
  put32(empty, 6, 7418);
  a.decode_logbook_(empty);
  assert(a.hub_logbook() == nullptr);
  a.can_send = false;
  assert(!a.request_hub_logbook(one) && !a.hub_logbook_pending());
}
"""
    with tempfile.TemporaryDirectory() as work:
        source = pathlib.Path(work) / "decode.cpp"
        source.write_text(harness + cases)
        executable = source.with_suffix("")
        subprocess.run(["g++", "-std=c++17", str(source), "-o", str(executable)], check=True)
        subprocess.run([executable], check=True)
    print("PASS decodor JK, cadre 37/50, atribuire per instanță, timeout, jurnal gol și răspuns incomplet")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]).resolve())
