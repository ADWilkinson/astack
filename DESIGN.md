---
colors:
  ground: "#191d23"
  ink: "#eee9dd"
  ember: "#cbaa78"
  deck-copy: "#c0cbd4"
  block-type-shade: "#6f6a5f"
  deep-water: "#102230"
  hull-shadow: "#182432"
  crest: "#81b9b4"
---

# astack README artwork

I use the same galleon and block letters here as on [andrewwilkinson.io](https://andrewwilkinson.io/). The gold full stop comes from my homepage. The byline is JetBrains Mono Medium, outlined so GitHub can draw it without fetching a font.

The [wide cover](docs/img/astack-voyage.svg) puts the ship alongside the name. The [phone cover](docs/img/astack-voyage-mobile.svg) moves it below. Keep the masthead and keel in frame through the four pixels of movement. With reduced motion enabled, the ship stays still.

Both SVGs stand alone. To refresh them from the site, use the paths from `blockType("astack.")` in `agent-site/site/block-type.ts` and `shipSvg()` in `agent-site/site/iso.ts`. The water uses the dusk palette. Check the rendered README in both GitHub themes at 390 and 1440 px.
