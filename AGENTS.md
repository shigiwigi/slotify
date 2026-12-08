# Working on Slotify

- Keep frontend commands in `frontend/` and PlatformIO commands in `firmware/`.
- Verify frontend changes with `npm run lint` and `npm run build`. Use the local Firebase emulators for Auth, rules and reservation checks. See [development setup](docs/development.md).
- Build both `esp32dev` and `bluepill_f103c8` when changing firmware. Use the [wiring guide](hardware/README.md) to check pin assignments against the definitions before changing hardware.
- Keep the dashboards, Firebase rules, and device protocol aligned. Update [architecture](docs/architecture.md) and [project status](PROJECT_STATUS.md) when those contracts or verification results change.
- Use synthetic demo data and isolated test projects. Keep Firebase targets, Wi-Fi and device credentials, and flashed binaries containing credentials out of Git. Ask before using a real Firebase project or operating attached hardware.
- Keep [provenance](docs/provenance.md) up to date when source contributions or publication decisions are confirmed.
