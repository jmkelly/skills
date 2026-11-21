---
name: browser-layout-probe
description: Reproduce a browser layout glitch with a Playwright geometry probe, then encode the repro as a regression test. Use when a page flashes, flickers, jumps, collapses, overlaps, or misbehaves while typing, scrolling, resizing, or opening a mobile keyboard.
---

# Browser layout probe

Probe the rendered page, not the CSS. A layout glitch is a property of the running page.

`scripts/probe.mjs` opens a URL in Chromium, samples the geometry of chosen elements every frame, and reports any element that moves while you type. It can install a fake `visualViewport` and animate a keyboard over the page, which is the only way to reproduce iOS keyboard bugs in Chromium.

## Probe

Run from the target repo so Node resolves its Playwright.

```bash
node ~/.agents/skills/browser-layout-probe/scripts/probe.mjs \
  --url http://localhost:8787 \
  --wait-for 'body[data-state="waiting"]' \
  --viewport 1024x768 \
  --fake-keyboard 430 \
  --type '#chat-input' \
  --type-text 'hello there' \
  --selectors '.app,.composer,#messages' \
  --screenshot /tmp/layout.png
```

The probe exits 1 when a selected element moves by more than `--tolerance` pixels after the keyboard settles, when a selected element falls outside the visible area, or when the page overflows horizontally. Read the `ranges` in the JSON. A moving selector is the defect. A missing selector is a broken assumption in the probe.

Useful options:

- `--viewport WxH` starts at a device size. Try the phone, tablet portrait, and tablet landscape sizes that matter.
- `--fake-keyboard HEIGHT` shrinks only `visualViewport`, the way iOS Safari does.
- `--ignore-https` accepts a self-signed or private certificate.
- `--type SELECTOR` and `--type-text TEXT` type into the page. Each keystroke dispatches a visual viewport `scroll` event, matching Safari's caret panning.
- `--selectors a,b,c` chooses the frame and content boxes to watch. Watch the elements that must not move, not the one that is supposed to animate.

## Turn the probe into a test

1. Reproduce the glitch on the old code. Record the moving box and the frame where it moved.
2. Write the regression assertion in the repo's e2e suite. Assert visible geometry: the frame stays still, the shell stays inside the visible area, the composer and primary action stay above the keyboard, and the newest content stays in view.
3. Fix the first wrong state. Do not hide the movement with a transition, a debounce, or an overflow guard.
4. Run the new test on the old code and watch it fail, then on the fixed code and watch it pass.

## Keyboard trap

Chromium resizes the layout viewport with the keyboard. iOS Safari resizes only the visual viewport. A check that shrinks the page viewport tests a different bug. Install the fake visual viewport first, animate only its height, and leave `window.innerHeight` alone. That is why this probe exists.

## Fences

- A screenshot is evidence, not an assertion. Pin the geometry.
- Sample after the keyboard animation settles. Movement during the animation is expected.
- Keep the probe and the regression test in the repo when the glitch can return.
