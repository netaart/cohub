---
"@neta-art/cohub": minor
---

The host bridge adds `navigation.open`: after `navigation.interceptOpen`, a native host hands the links it receives to the page as `navigation.open { path }` events instead of reloading the document, so the page can push them on top of what is on screen.
