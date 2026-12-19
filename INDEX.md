# UI proof: Paste icon (`PasteButton`)

- Before (exact base `main`): `1cd7ed85c6bcf9f87fb7f27f5140e65ffdf2edaa`
- After (PR head `fix/paste-icon`): `253e0064ce2f0a99058436757601d6e277999cdc`
- Fixture: `funded` (mobile Send `390×844` @2x, iOS compact layout) and `dashpay-connected-apps` (desktop Connect an app `1280×800` @2x), light and dark themes.
- Delta: replaces the lined rectangle Paste glyph with a clipboard + overlapping folded-corner sheet (`doc.on.clipboard`) matching iOS `UIPasteControl`.
