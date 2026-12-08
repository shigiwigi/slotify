# Project status

Slotify is a completed smart parking management project. The standalone snapshot consolidates the latest available frontend and firmware worktrees. The root has separate setup guides for the browser demo and hardware bring-up. The original Firebase project and original checkouts were left untouched.

## Verified

- Frontend dependencies installed from the lockfile. Lint and build completed. Lint reports one existing camera-effect warning and Vite reports a JavaScript bundle over 500 kB.
- The local Auth and Realtime Database emulators enforced anonymous, unassigned, customer, admin, and device access. Checks covered reservation ownership, checkout without clearing occupancy, device telemetry and command clearance, and denial of cross-role writes.
- The browser demo supported sign-in, customer reservation and checkout, admin live updates, open and release command writes, and route restrictions against the local emulator.
- PlatformIO Core 6.2.0 compiled `esp32dev` and `bluepill_f103c8` with no real credentials. The ESP32 build reported warnings from the LCD and servo libraries.

## Open

- No physical bench test has been run. Verify actual UART wiring, bay and beam sensors, gate movement and interlocks, live device TLS and Firebase auth, LCD, buzzer, RFID and the optional camera with the [bench checklist](hardware/README.md#bench-checklist).
- The frontend intentionally retains shared reads of demo bay and scan records for enrolled users. Use synthetic plates and test tags. Model gate state is based on software reports, and web commands share one slot per command type.
- [Provenance](docs/provenance.md) records the verified individual frontend contribution and collective Slotify team credit. The repository owner confirmed public redistribution rights and visibility.
