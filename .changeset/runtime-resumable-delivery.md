---
"@neta-art/cohub": patch
"@neta-art/cohub-cli": patch
---

Long local Turns survive disconnects: after reconnecting, the Runtime sends only what Cohub is missing and live progress continues, instead of replaying the whole result. Confirming that a Turn stopped now also ends it on the machine.
