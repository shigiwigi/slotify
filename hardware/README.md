# Model wiring and bring-up

## Board link

| STM32 Blue Pill | ESP32 | Signal |
| --- | --- | --- |
| PA9 | GPIO16 | STM32 TX to ESP32 RX2 |
| PA10 | GPIO17 | STM32 RX from ESP32 TX2 |
| GND | GND | Shared UART reference |

Both ends use 3.3 V UART logic at 115200 baud, 8 data bits, no parity and one stop bit.

## STM32 inputs

| Signal | Pin |
| --- | --- |
| Ground bay G1 | PB0 |
| Ground bay G2 | PB1 |
| Ground bay G3 | PB10 |
| Reserved bay R1 | PB11 |
| Reserved bay R2 | PB12 |
| Reserved bay R3 | PB13 |
| Reserved bay R4 | PB14 |
| Entry break-beam | PA3 |
| Exit break-beam | PA1 |

Inputs use internal pullups and are active low. Verify module output voltages before connecting the sensors. Use logic-level conversion where appropriate and keep signal and supply grounds referenced.

## ESP32 peripherals

| Peripheral | Pins or setting |
| --- | --- |
| MFRC522, 3.3 V SPI | SCK GPIO18, MISO GPIO19, MOSI GPIO23, SS/SDA GPIO5, RST GPIO4 |
| I²C LCD | SDA GPIO21, SCL GPIO22, address 0x27, 16×2 |
| Piezo drive | GPIO27 |
| Entry, exit, and reserved ramp servo control | GPIO13, GPIO33, and GPIO14 respectively |

Use a regulated servo supply sized for the selected servos, with a common ground. Check power and signal requirements for the I²C backpack, including the voltage of its pullups. Firmware currently uses 0°/90° travel, with reserved ramp angles reversed. Calibrate the individual horn and linkage before coupling it to the model gate.

## Bench checklist

1. Build the PlatformIO environments `bluepill_f103c8` (ST-LINK) and `esp32dev` (USB serial). The Blue Pill configuration retains an adapter TAP ID and reset settings from the original setup. Check these against the actual board and programmer if ST-LINK upload fails.
2. Assemble the UART link and sensors with gate servos disconnected. Verify all seven slot reports and both beam messages. Confirm that the physical labels match the dashboard.
3. Verify the optional LCD and RFID reader with the ESP32 serial monitor. Test with a synthetic reservation and test tag, then confirm an unregistered test tag leaves the ramp shut.
4. Check all gate servos unloaded and confirm direction, sweep, timing, startup position, admin hold, and release before coupling the linkage. Keep hands clear of moving parts. Confirm actual movement separately from the web status.
5. Verify buzzer commands, Wi-Fi interruption and reconnect behavior, and safe handling of a stale web command. If testing video, configure the optional LAN camera independently. Its HTTP stream may be blocked as mixed content when the dashboard is served over HTTPS.
