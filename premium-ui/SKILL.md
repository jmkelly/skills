---
name: premium-ui
description: "Make a generated or generic UI read as a real brand, not AI slop: define a point of view, audit the tells, then run a seven-point polish pass."
disable-model-invocation: true
---

# Premium UI

Three passes. The brand pass may change composition and remove generic sections; the polish pass keeps the resulting inventory and only changes emphasis.

## 1. Brand pass

Write the product's point of view in one sentence, plus a design read: page type, audience, and visual language. Save a miniature design system in PRODUCT.md and DESIGN.md (tokens, component rules, one example each), so later screens refer to it instead of reinventing the brand. Name tokens and variants by purpose, not appearance.

Ground it in 3-6 real references. Take one principle from each, name it, and never copy the surface.

- **Mark:** a distinctive silhouette, not a generic glyph.
- **Type:** one display face plus one UI face, plus optionally one data face for machine data only; or one family with distinct weights.
- **Color:** neutral base, one accent hue with named jobs for action, attention, focus, and links, and a reason for it.
- **Icons and illustrations:** one icon pack, one illustration style. No emoji.
- **Layout signature:** one repeated composition that is recognizably this product.

**Cover-the-logo test:** hide the logo and brand name. Can you still tell which product this is? If not, the brand is not doing any work.

## 2. Slop audit

Remove the tells:

- an eyebrow title above the headline that carries no real information
- gradient text with no brand reason
- monospace used as decoration
- rows of badges or unique selling points
- emoji icons and generic mascots
- the same split section repeated down the page
- one dark theme top to bottom with no contrast or atmosphere
- a wall of links with no hierarchy
- fake precision such as 99.99%
- more than one competing primary action; use progressive disclosure

Distinctive is not busy: cut decoration and sections that carry no meaning.

## 3. Polish pass

Keep the same components and sections; tune one concern per turn, re-rendering after each.

1. **Focus.** Name the screen's one job. Make that element the most prominent and contrasting; demote or remove everything else. *"This page is for [job]. Keep one primary button, make the second a text link, demote the stats panel."*
2. **Grid.** Snap every margin, padding, and gap to a 4/8px scale. Related elements sit closer to each other than to their section boundary. *"Align spacing to an 8px grid; group each label with its field."*
3. **Hierarchy.** Two font families, plus a data face only for machine data. Carry it with weight and color more than size: headings darker and bolder, secondary text soft gray, body lines short. *"Use one font; headings bolder but smaller; supporting text gray."*
4. **Color.** Neutral base with a hint of brand; one accent hue reserved for action, focus, attention, and links. *"Remove the gradient; neutral shades; brand color only where it means action or attention."*
5. **Content.** Replace every placeholder with specific product facts, names, prices, copy, quotes, and real product evidence (screens, photos, or a live sample) in the product's voice; show the product in use. Label invented sample content as sample. *"Use the real product name, features, price, and client quote; replace all placeholders."*
6. **Details.** One radius scale, nested radii smaller than the parent, hairline 1px borders, soft layered shadows, matched icon size and stroke. *"Unify radii, add 1px borders, soften shadows, align icons with the text."*
7. **Motion.** Animate from the interaction origin: menu from its trigger, sheet from the edge, notification from the top. Short durations, exits faster than entrances, no pop-in. Every animation must carry state or attention; delete decorative motion. *"Menu grows from its trigger; notifications stack; all motion short and smooth."*

**Preflight.** Check 1440 and 390: no overflow, visible keyboard focus, text contrast, reduced motion, and the main journey. Done when the cover-the-logo test passes, no slop tell remains, and preflight is green.
