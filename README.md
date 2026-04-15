# roomi 🏡

Swipe-to-match roommate finder for students. Tinder-style UX, vibe-based compatibility scoring, mutual matches with chat, IG linking.

## run it

```bash
python3 -m http.server 8000
# open http://localhost:8000/?reset=1
```

Or just open `index.html` directly.

## stack

Vanilla HTML/CSS/JS. No build step. localStorage persistence.

- `index.html` — layout
- `styles.css` — design system (gradients, glassmorphism, animations)
- `app.js` — swipe physics, compatibility engine, chat, match flow
- `data.js` — 24 mock student profiles

## controls

- Drag cards, or use action buttons
- Keyboard: `←` pass · `→` like · `↑` super · `↓` rewind
- Tap a card for the full profile + compatibility breakdown
