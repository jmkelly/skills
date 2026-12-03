---
name: premium-ui
description: "Make a generated or generic UI read as a real brand, not AI slop: source the palette and voice from the product, audit the tells, shape the cards, then run a seven-point polish pass."
disable-model-invocation: true
---

# Premium UI

Four passes. The brand and card passes may change composition and remove generic sections; the polish pass keeps the resulting inventory and only changes emphasis.

Convergence is the default: an app with no source borrows the training median. The brand pass asks for a source; the other passes enforce it.

## 1. Brand pass

Write PRODUCT.md first: a one-sentence point of view, a design read (page type, audience, visual language), the brand source, the voice chart, and the lexicon. Write DESIGN.md next: the seed, its ramps, role tokens, type, spacing, radii, component rules, one example each. Later screens read both instead of reinventing the brand; if they exist, read them first and extend them instead of forking a second brand. Name tokens and variants by purpose, not appearance.

The full ramp table, role map, and voice worksheet are in [references/brand-system.md](references/brand-system.md).

**Source before you style.** Use the product's real ingredients: name, category, audience, existing logo and brand guide, the product's own nouns and existing copy, competitors, and the words customers use in reviews and support. An existing brand guide wins over anything invented here; without one, choose a **brand seed** from what the product is actually about (its mark, material, place, process, or subject) and write the seed's source line and reason in PRODUCT.md. A palette with no traceable source is a kit default.

Ground the point of view in 3-6 real references. Take one principle from each, name it in PRODUCT.md, and never copy the surface.

- **Mark:** a distinctive silhouette, not a generic glyph.
- **Type:** one display face, one UI face, and optionally one data face for machine data only; or one family with distinct weights. Choose each for the brand's character and name the reason.
- **Palette:** one seed, a tinted neutral spine, roles named by job, and a stated color character.
- **Icons and illustrations:** one icon pack, one illustration style. No emoji.
- **Layout signature:** one repeated composition that is recognizably this product.

**Palette.** Derive the system; do not decorate with it.

1. Find the seed in this order: official brand values (brand guide, SVG fills, site CSS variables, `theme-color`), a clean sample of the mark (ignore background and anti-aliased edges), the product's subject chosen by hand. If the mark is monochrome, its ink anchors the neutrals and the accent comes from the subject or an existing brand color.
2. Build a 50-900 ramp from the seed in OKLCH (extend to 950 for dark mode), with lightness held and chroma eased at both ends; generate it with a tool (Radix custom palette, Material Theme Builder, an OKLCH picker) rather than eyeballing. Build the neutral spine the same way, carrying 0.01-0.03 chroma at the seed's hue, so the grays share the brand's temperature.
3. Assign roles by job, not hue: surface, raised surface, ink, muted, border, action, focus, attention, link, and status. Hover and pressed are the next steps. Status keeps conventional green, amber, red, and blue, tuned to sit beside the brand, never borrowed from it. Add a second or third brand color only from a hue rotation (complement, split-complement, analogous) and only for a named job; one accent with a job beats three without.
4. Record the seed, the role map, and the brand's color character (temperature, chroma level, contrast) in DESIGN.md. Check every text-on-surface pair; walk the ramp a step darker when one fails.

**Voice and copy.** Copy is brand material, not filler around the layout. Define it before writing screens.

- **Positioning:** one sentence, "For [audience] who [problem], [product] is the [category] that [difference], because [proof]." Add three or four message pillars, each with a proof point.
- **Voice chart:** 3-5 traits written as "X, not Y" (plain, not simplistic; warm, not cute). For each trait, one sentence that passes and one that fails.
- **Tone:** the voice stays fixed; tone shifts for errors, pricing, bad news, and saying no. Place the voice on the four dimensions: funny-serious, formal-casual, respectful-irreverent, enthusiastic-matter-of-fact.
- **Lexicon:** two lists, words this product uses (its own nouns, the audience's words, concrete verbs) and words it never uses (category filler, unprovable claims, AI vocabulary), paired "instead of / use" with the reason.
- **Evidence:** copy names real objects, prices, people, places, and numbers with sources; show the product in use. Label invented samples as sample.

**Cover-the-logo test:** hide the logo and brand name. Can you still tell which product this is? If not, strengthen the mark, type, palette, or layout signature until you can.

**Rename test:** swap in a competitor's name. If the copy still reads true, it is category copy. Rewrite it until only this product could say it.

**Lineup test:** put this screen beside the last product you styled. If the palettes, type, and voice could swap without either looking wrong, the brand pass failed; change the seed, the color character, or the voice until they could not.

Done when both files are written, every brand color traces to the seed, and the three tests pass.

## 2. Slop audit

Remove the median, not just the purple. The tells:

- an indigo or violet accent on a cool gray shell, the Tailwind/shadcn default
- Inter or the current starter font as the only face, with no brand reason
- three equal cards in a row, each with an icon in a tinted square
- an eyebrow or pill badge above the headline that carries no real information
- gradient text with no brand reason
- monospace used as decoration
- rows of badges or unique selling points
- emoji icons and generic mascots
- the same split section repeated down the page
- one flat theme from top to bottom with no section contrast
- a wall of links with no hierarchy
- fake precision such as 99.99%
- copy that says elevate, unlock, seamless, or revolutionize
- more than one competing primary action; use progressive disclosure

Replacing a tell with its opposite is not a fix: the beige and terracotta "less AI" palette is the next median. Replace it with a value sourced in the brand pass.

Distinctive comes from restraint: cut decoration and sections that carry no meaning.

## 3. Card pass

A card is everything about one thing, grouped so the chunk still means something alone. Use cards to fix messy sets, not to decorate them.

1. **Layout before box.** Fix alignment, grouping, and spacing first; add the box only to mark the group. A thumbnail with its own edge and tightly packed text is already a card. Test: paste the card on another page. If it stops meaning anything (a menu, toolbar, or page chrome), it is not a card; drop the box.
2. **Elevation follows interaction.** Give the most interactive element the strongest treatment (lighter surface, shadow, accent); give passive info a hairline separator. The form is the card even when other blocks have boxes. Make the whole card clickable by stretching the link over it; keep buttons above the link, never inside it.
3. **Radius and padding move together.** Pick one radius scale by brand character, not card size: sharp reads serious, round reads friendly; start with padding at least as large as the radius. For equal padding, nest with `border-radius: max(0.75rem, calc(var(--outer-radius) - var(--padding)))` so the inner corner follows the outer one and clamps instead of going square; use `corner-shape: squircle` where supported for Apple-like corners, and trim the line box with `text-box: trim-both cap alphabetic` so equal padding looks equal.
4. **Answer the worry beside the button.** Put the doubt directly under the button: "Cancel anytime", "No card needed", "You won't be charged yet". One line, at the decision point.
5. **Keep only decision fields.** For every field, ask "would someone still click without this?" Delete the no. Comparison is across cards, so each field must earn its place on every card.
6. **Card the few, row the many.** Picking with the eyes calls for cards; comparing numbers or reading names calls for rows. Use both when the task splits: album covers in a grid, tracks in rows.
7. **Make the choice visible.** One filled primary button, a colored border, and a lighter surface mark the recommended plan before reading. Align prices and buttons across cards with `margin-top: auto` or, when features sit under the button, subgrid; make one card larger when it has a natural first read, and let that card reflow with container queries.

Done when every card survives isolation, the strongest treatment sits on the main interaction, and card sets align before reading.

*Card pass after Sajid, "The Easy Way to Fix Messy UIs" (https://youtu.be/FAGDMbL5SHQ).*

## 4. Polish pass

Keep the inventory from the brand and card passes; tune one concern per turn, re-rendering after each. Ask with named elements and numbers, not adjectives.

1. **Focus.** Name the screen's one job. Make that element the most prominent and contrasting; demote or remove everything else. *"This page is for [job]. Keep one primary button, make the second a text link, demote the stats panel."* On a long page, keep the job in reach: make the primary action's container sticky.
2. **Grid.** Snap every margin, padding, and gap to a 4/8px scale; make the gap between groups twice the gap within them, so related elements sit closer to each other than to their section boundary.
3. **Hierarchy.** One or two font families, plus an optional data face for machine data only. Carry it with weight and color more than size: headings darker and bolder, secondary text soft gray, body lines short. On a stat card, the one number carries the emphasis; its label and trend explain it, with a progress line when the number has a target.
4. **Color.** Resolve every color to the DESIGN.md ramp: surface, ink, border, action, focus, attention, link, and status each name a step. Hover and pressed are the next steps; no color enters outside the ramp.
5. **Content.** Write from PRODUCT.md's positioning, voice chart, lexicon, and message pillars. Replace every placeholder with specific product facts, names, prices, quotes, and real product evidence (screens, photos, or a live sample); show the product in use. Label invented sample content as sample. Reserve media space with a skeleton, and let an empty rating say "New listing", not 0. Rerun the rename test on every headline and CTA.
6. **Details.** One radius scale; nested radii follow the card pass; hairline 1px borders; soft layered shadows; matched icon size and stroke. Overlay icons get a dark fill with a light edge, or a circular backing, so they survive any media.
7. **Motion.** Animate from the interaction origin: menu from its trigger, sheet from the edge, notification from the top. Short durations, exits faster than entrances, no pop-in. Every animation must carry state or attention; delete decorative motion.

**Preflight.** Check in a browser at 1440 and 390: no overflow, visible keyboard focus, text contrast, reduced motion, aligned card sets, and the main journey. Done when the cover-the-logo and rename tests pass, no slop tell remains, every color resolves to the DESIGN.md ramp, and preflight is green.
