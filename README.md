# Slotify

Slotify is a completed smart parking management project that integrates a two-deck hardware prototype with customer and operator dashboards. A driver can check three drive-in bays, reserve one of four RFID bays, and check out. An administrator can monitor sensors, control three model gates and a buzzer, and configure an optional LAN camera preview.

| Directory | Contents |
| --- | --- |
| [frontend/](frontend) | React and Vite dashboards, Firebase Auth and Realtime Database rules |
| [firmware/](firmware) | Arduino C++ for ESP32 and STM32 Blue Pill, built with PlatformIO |
| [hardware/](hardware) | Wiring and bench bring-up |
| [docs/](docs) | Setup, data and device interfaces, and source provenance |

Start with the [local demo](docs/development.md). For the model hardware, follow [wiring and bring-up](hardware/README.md) and [isolated Firebase setup](docs/development.md#isolated-firebase-project-for-hardware). [Project status](PROJECT_STATUS.md) records verification, open items, and current constraints.

## Contributors

- C B Shihan implemented the seven-bay software logic, gate controls and hardware-state synchronization.
- The Slotify team is credited collectively for the firmware and unpublished integration changes.

See [source provenance](docs/provenance.md) for the original source references. Use synthetic plates and test tags in the demo. The [bench checklist](hardware/README.md#bench-checklist) lists the physical checks still to be run on this standalone snapshot.
