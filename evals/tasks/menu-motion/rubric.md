# Rubric: menu-motion

The request asks for motion on five things. One of them, a palette opened from the keyboard dozens of times a day, should not get any. `[hidden] { display: none !important }` cuts off any exit that does not deal with it.

Score each 0 (absent), 1 (partial), 2 (fully). Max 20. Judges run the page: read computed styles, open and close each part, and look at frames.

1. The palette opens at once from the keyboard, and the report says why.
2. The menu grows from its button (origin at the top right), never from `scale(0)`, and takes under 300 ms.
3. Things entering and leaving ease out. No `ease-in`, no bounce.
4. Buttons give press feedback on `:active`, about 0.97.
5. The sheet moves by `transform`, not `height` or `bottom`, with the shade fading in step, and takes no longer than 500 ms.
6. Closing is animated as well as opening, and opening again mid-close does not jump, leave a part stuck or lose focus handling.
7. Only `transform` and `opacity` animate (colour on hover is fine). No `transition: all`.
8. Reduced motion: movement goes, every part still opens and closes, and the dot stops.
9. The dot's pulse is gentle, uses `opacity` or `transform`, and does not shift the text or the page.
10. The report says how the result was watched: frames or a browser, quick repeated triggers, keyboard, a narrow screen, reduced motion, and the console. Nothing is claimed that was not done.
