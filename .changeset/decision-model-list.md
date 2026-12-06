---
"@neta-art/cohub": minor
"@neta-art/cohub-cli": minor
---

List decision models: `GET /api/models?modelType=decision` and `client.models.listDecision()` return the models `space.decision()` accepts, with the default marked and any personal offer. `cohub models ls --model-type decision` prints them and `cohub decision` points there when a model is not found. Generation models no longer have a `decision` category, so `--category decision` is gone.
