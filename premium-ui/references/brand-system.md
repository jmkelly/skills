# Brand system recipe

Companion to [SKILL.md](../SKILL.md). The brand pass needs two things most UI skills leave out: a palette that starts from the product's own color, and copy that starts from the product's own position and voice. Without a source, both collapse to the training median: indigo on cool gray, Inter, three equal cards, and "elevate your workflow".

The mechanism is not a mystery. A model asked for a modern page returns the most probable page, and the most probable page is the average of public code and public sites. The average is Tailwind's indigo, Inter, a centered headline, and three feature cards. Asking for "less AI" moves to the next average, usually beige with a terracotta accent. A prohibition is not a decision. The fix is a source and constraints a reviewer can check.

## Palette from a seed

### Find the seed

Search in this order and stop at the first real value:

1. **Official brand values.** The brand guide, press kit, `/brand` page, or a design tokens file. Hex, RGB, or Pantone. Official values beat every sample.
2. **The mark itself.** An SVG logo states its colors in `fill` attributes; read them directly. For a raster mark, sample the middle of flat areas, never edges. Ignore near-white and near-black background, anti-aliasing, shadows, and highlights. Take three readings of the same area and use the value they agree on.
3. **The live product.** CSS custom properties such as `--brand` or `--primary`, the `theme-color` meta tag, or the most common non-neutral color in the stylesheet.
4. **The product's subject.** If there is no brand yet, choose a color the product is actually about: the paper of a book, the steel of a container yard, the clay of a skincare line, the signal orange of a rescue service. Write one line saying why. A color chosen for a reason can be defended; a color chosen because it looks modern cannot.

If the mark is monochrome, its ink anchors the neutrals and the accent comes from the product's subject or an existing brand color.

Treat a starter template's styles and a placeholder mark from an icon pack as kit defaults, not brand sources. If that is all the product has, use the subject. A category default (blue for finance, green for health, purple for AI) is a convention, not a source; if you use one, state what makes this product's version different.

Record the seed hex and the color character below in DESIGN.md; the source line goes in PRODUCT.md.

### Build the ramps

Work in OKLCH so equal lightness steps look equal across hues. HSL lies about brightness: pure yellow and pure blue are both "50% lightness", yet one is almost invisible on white and the other is very dark.

A 10-step ramp is enough for a product UI. One published starting curve:

| Step | L | Chroma share of seed |
| --- | --- | --- |
| 50 | 0.97 | 20% |
| 100 | 0.93 | 35% |
| 200 | 0.87 | 55% |
| 300 | 0.79 | 75% |
| 400 | 0.70 | 90% |
| 500 | 0.61 | 100% |
| 600 | 0.52 | 100% |
| 700 | 0.44 | 100% |
| 800 | 0.35 | 90% |
| 900 | 0.26 | 75% |

Pin the seed at the step nearest its measured L, then keep the curve monotonic. Clamp every step to the sRGB gamut; a clipped color is a color you did not choose. Use a generator when you can: Radix's custom palette gives 12 documented steps, Material Theme Builder gives HCT tonal palettes and roles. The curve above is a default, not a law. Move it to match the brand's contrast character, then fix it for the whole system.

**Neutral spine.** Same steps, seed hue or a neighboring hue that matches the brand's temperature, chroma 0.01-0.03 capped below the seed's own chroma, and 0.004 at step 50. The tint should be felt, not read as a color: a warm paper gray for a warm brand, a cool steel gray for a cool one. Pure gray next to a brand color reads as a default.

**Chroma character.** Decide and record how colorful the brand is: quiet (cap the action step around 60% of the seed's chroma), true (use the seed), or bold (raise the middle steps, keep the pale steps clean). Two brands with the same hue but different chroma character should not look like siblings.

**Contrast character.** Decide whether the system reads soft or sharp. Soft systems keep more steps close together and use borders over shadows; sharp systems jump further between surface and ink and use fewer mid tones. Record the choice with the seed.

### Assign roles

Name tokens by job. One mapping that works with the 10-step ramp:

| Role | Light step | Notes |
| --- | --- | --- |
| surface | 50 | page background |
| surface-raised | 100 | cards, popovers, menus |
| border-subtle | 200 | dividers |
| border-control | 500 | inputs and controls; 3:1 |
| ink | 900 | body text |
| ink-muted | 600 | secondary text |
| action | 600 | filled primary button |
| action-hover | 700 | |
| action-pressed | 800 | |
| on-action | 50 or white | whichever passes on action |
| focus | 500 | focus ring; 3:1 |
| link | 700 | text links |
| attention | second hue, 600 | badges and notices that are not status |
| status-success, status-warning, status-error, status-info | conventional 600 | own ramps, not the brand hue |

Radix's 12 steps map to the same jobs: 1-2 backgrounds, 3-5 component backgrounds and states, 6-8 borders and focus, 9-10 solids, 11-12 text. Material's roles do the same under different names.

**Second color.** Add one only when it has a job (attention, a secondary category, a data series). Derive it by rotating the seed hue: complement +180, split-complement +150 or +210, analogous +30. Keep the seed's lightness and lower the chroma a little so the support color does not shout. A second accent with no job is decoration.

**Dark mode.** Compute it, do not invert it. Extend the ramp to 950 if needed. Surfaces take 900-950, raised surfaces step up, borders sit above the surface, ink takes 50-100, and action moves to 400-500 with dark on-action text. Recheck every pair.

### Contrast and finish

- Body text on its surface: 4.5:1. Large text: 3:1. Control borders, focus rings, and meaningful icons: 3:1.
- The three pairs that matter most: ink on surface, muted on surface, on-action on action.
- If a pair fails, walk the ramp one step darker or lighter. Do not invent a value.
- A palette is done when every color in the UI resolves to a role and a step, and every step traces to the seed.

### Divergence check

Two products, two seeds, two systems. Spine and Relay are invented examples; treat their facts as sample content:

| | Spine (bookshop inventory) | Relay (freight tracking) |
| --- | --- | --- |
| Seed | oxblood #7A2E2E | cobalt #1F4FD8 |
| Neutral | warm paper, C 0.015, hue 40 | cool steel, C 0.02, hue 250 |
| Character | quiet chroma, soft contrast | true chroma, sharp contrast |
| Action | 700 oxblood, cream text | 600 cobalt, white text |
| Display type | literary serif | compressed grotesk |
| Voice | plain, dry, precise | calm, exact, urgent only when late |
| Hero copy | "See which titles to reorder before the shop closes tonight." | "Container MSKU 4471 cleared customs at 14:20. It reaches the yard Thursday, 06:00." |

Swap the two palettes between the apps. Each screen should look wrong. If either still looks fine, the palette was decoration.

## Copy from the brand

### Position and pillars

Write the positioning sentence before any screen copy:

> For [audience] who [problem], [product] is the [category] that [difference], because [proof].

For Spine:

> For independent booksellers who run out of the titles customers ask for, Spine is the inventory tool that watches the shop's own sales, because it was built with booksellers and reads the same wholesaler feeds they do.

Test it: read three competitor homepages. If any of them could sign the sentence, the difference is too vague.

Then write three or four message pillars. Each pillar gets a headline, two or three supporting messages, and a proof point (a result, a customer, a number with a source, a demonstration). A claim without proof is a slogan.

For Spine:

- **Reorder before the gap.** Sales velocity by title, with a suggested order when a title is about to run out. Proof: stockouts fell from 9% to 6% of titles across 41 shops in the first year.
- **One screen for the shop floor.** Search, receive, and reorder without a spreadsheet. Proof: the receiving flow takes under two minutes in a live shop.
- **Built with booksellers.** The wholesaler feeds and the subject terms are the ones shops already use. Proof: twelve shops in the pilot, all independent.

### Voice chart

Before writing new copy, sort the existing copy into two piles: lines only this product could say, and lines any competitor could say. The first pile is the voice; the second is the rewrite list.

Choose three to five traits, each written as "X, not Y". The second half is the boundary that stops the trait becoming its worst version. Derive the traits from the positioning and the product's existing material, not from a generic personality list; a trait that could describe any product is not a trait. Worked example for Spine:

| Trait | What it means | Do | Don't |
| --- | --- | --- | --- |
| Plain, not simplistic | Short words, real nouns, no jargon | "See which titles to reorder before the shop closes tonight." | "Our platform facilitates inventory optimization." |
| Direct, not curt | Lead with the conclusion; keep the manners | "Your card was declined on Monday. Your account pauses Friday unless it's updated." | "Thanks for reaching out! We wanted to follow up on a few things regarding your account." |
| Precise, not pedantic | Every number names its source | "Stockouts fell from 9% to 6% of titles across 41 shops in the first year." | "Shops cut stockouts by 30%." |
| Warm, not cute | Sound like a sharp colleague, not a mascot | "You'll see the new alerts the next time you log in." | "Users will find the new alerts a real page-turner." |

The "Don't" column does most of the work. It is where generic copy drifts, and it gives the next writer a sentence that fails the rule.

### Tone

Voice stays fixed; tone moves with the moment. Place the voice on NN/g's four dimensions:

- funny to serious
- formal to casual
- respectful to irreverent
- enthusiastic to matter-of-fact

Decide the tone for the hard moments in advance: an error, an outage, a price increase, a refusal. The same voice, with the humor and enthusiasm turned down and clarity turned up.

### Lexicon

Two lists, plus the reason:

| Instead of | Use | Why |
| --- | --- | --- |
| "leverage", "utilize" | "use" | plainer |
| "seamless", "elevate", "unlock" | the specific outcome | says nothing |
| "users" | the audience's own noun: readers, drivers, booksellers | recognition |
| "analytics platform" | the product's own category word | not the competitor's category |
| "30% faster" | "cut reporting from 40 minutes to 28" | proof, not a claim |

Pull the "Use" column from real material: customer reviews, support tickets, sales calls, the product's own object names. Add the words the product refuses, especially category filler that every competitor uses.

### Rewrite test

Take each headline, CTA, and empty state. Replace the brand name with a competitor's. If the sentence still reads true, it is category copy. Rewrite until only this product could say it.

Before: "Elevate your workflow with seamless automation."
After: "See which titles to reorder before the shop closes tonight."

The after line names the object (titles), the moment (before the shop closes), and the action (reorder). It could only come from a bookshop tool.

## Record in the two files

PRODUCT.md carries the point of view, the design read, the seed source, the positioning sentence, the message pillars with proof, the voice chart, and the lexicon.

DESIGN.md carries the seed, the ramps, the role map, the color character (temperature, chroma, contrast), type, spacing, radii, component rules, and one example of each component.

Later screens read both. A new color is a ramp step plus a role, never a fresh picker value. A new sentence passes the voice chart and the rename test, never just the layout.

## Sources

- Why AI output converges, and why "less AI" moves to the next median: [Why AI-Generated Websites Look the Same](https://ipassas.com/graphic_design_and_typography/why-every-ai-made-website-looks-the-same/)
- Material 3 tonal palettes and color roles: [Material Color System](https://m3.material.io/styles/color/system/how-the-system-works)
- Radix 12-step semantics: [Understanding the scale](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale)
- OKLCH: [A perceptual color space for image processing](https://bottosson.github.io/posts/oklab/)
- Tonal ramp recipe with lightness and chroma curves: [Build a color palette with tonal ramps](https://padding.tech/tutorials/build-a-colour-palette-with-tonal-ramps)
- Deriving a UI system from one brand color: [From One Brand Color to a Full UI Color System](https://coloridex.com/guide/from-one-color-to-a-design-system)
- Logo color extraction and its failure modes: [The Best Way to Extract Dominant Colors From a Logo](https://colorize.design/blog/extract-dominant-colors-from-a-logo)
- Tone dimensions: [The Four Dimensions of Tone of Voice](https://www.nngroup.com/articles/tone-of-voice-dimensions)
- Voice vs tone, trait bounds: [Mailchimp Voice and Tone](https://styleguide.mailchimp.com/voice-and-tone)
- Brand lexicon: [How to build a brand lexicon](https://zapier.com/blog/brand-lexicon/)
- Voice traits as testable rules: [Brand Voice Playbook](https://aajconsult.com/playbooks/brand-voice-playbook)
