# Changelog

## Standalone consolidation

- Combined the current React dashboards and ESP32 and STM32 firmware into one project. Preserved the seven-bay layout, reservation flow, gate controls, LCD, RFID and buzzer behavior.
- Added local Firebase Auth and Database emulators, scoped Database rules, and explicit web and device configuration. Admin access now comes from a Firebase Auth claim. Customer reservation releases preserve sensor occupancy.
- Switched ESP32 cloud requests to certificate-verified HTTPS with a dedicated device login. Removed inherited project and master-card values from distributable source.
- Added architecture, setup, wiring, bench checks, and source provenance documentation.
