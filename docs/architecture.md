# Architecture and interfaces

```mermaid
flowchart LR
    Driver["Driver dashboard"] <-->|"Listen and reserve"| RTDB["Firebase Realtime Database"]
    Admin["Admin dashboard"] <-->|"Monitor and control"| RTDB
    Driver --> Auth["Firebase Authentication"]
    Admin --> Auth
    ESP["ESP32 bridge"] <-->|"Authenticated HTTPS"| RTDB
    ESP -->|"Device sign-in"| Auth
    STM["STM32 Blue Pill"] <-->|"UART 115200, 8N1"| ESP
    Sensors["Seven bay sensors and two beam sensors"] --> STM
    RFID["MFRC522 reader"] --> ESP
    ESP --> Outputs["Three model gates, LCD and buzzer"]
    Camera["Optional LAN camera"] -->|"HTTP stream"| Admin
```

| Database path | Purpose |
| --- | --- |
| `slots/ground/G1..G3/occupied`, `slots/top/R1..R4/occupied` | Sensor state reported by the ESP32 |
| `slots/top/R1..R4` | Reservation state and `ownerUid`; reservation creation uses a transaction |
| `gates/{entry,exit,reserved}` | Gate state and manual override |
| `commands/gateTrigger`, `commands/buzzerTrigger` | Admin requests polled and cleared by the ESP32 |
| `control`, `alerts/buzzer` | Buzzer requests and reported alerts |
| `rfid` | Last ramp scan result |
| `camera` | Admin-only config for an optional browser-side camera stream |

The STM32 emits newline-delimited `SLOT:G1:1` or `SLOT:G1:0` occupancy, and `GATE:ENTRY:TRIGGER` or `GATE:EXIT:TRIGGER` on a beam break. It broadcasts bay states every three seconds and in response to `REQ:STATUS`. The ESP32 applies automatic gate timing locally and polls the reservation and command branches over HTTPS. Fresh admin open commands hold the selected barrier open until an operator closes or releases it.

Firebase rules enforce `slotifyRole` claims. Customers can create or clear their own reservation, while the device writes occupancy independently. Invited users share read access to the prototype's bay records and latest RFID event. Those records include plate and UID fields intended for synthetic demonstration data. Admin requests use shared command slots, which are suitable for a single operator and device on the bench. An admin dashboard state update can precede physical movement. A reported gate state is not an independent position measurement.
