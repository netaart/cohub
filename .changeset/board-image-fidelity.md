---
"@neta-art/cohub": patch
---

Board pictures stay sharp when zoomed in: they map texel for pixel, load their source once shown at natural size or larger, show hard pixels past 2× magnification, and render at full density in a 2560×1440 window at 2x (`BoardDeviceBudget.canvasPixels`).
