# React Bits components

Copied unchanged from [React Bits](https://reactbits.dev) (TypeScript + CSS variants, fetched 17 December 2026), apart from a `// @ts-nocheck` first line because the code does not meet this project's stricter TypeScript settings. ESLint skips this folder.

| Component | Source |
|---|---|
| `GradientText` | https://reactbits.dev/r/GradientText-TS-CSS.json |
| `ShapeGrid` | https://reactbits.dev/r/ShapeGrid-TS-CSS.json |
| `ShinyText` | https://reactbits.dev/r/ShinyText-TS-CSS.json |
| `SpotlightCard` | https://reactbits.dev/r/SpotlightCard-TS-CSS.json |

**Use them only through `src/components/effects.tsx`.** These components set React `style` props. Rendered on the server, those become inline style attributes, which the content security policy blocks ([specs/web.md](../../../../../specs/web.md) section 9). The wrappers render plain content on the server and swap in the effect after hydration, when React applies styles through the DOM, which the policy allows.

## License

MIT + Commons Clause License Condition v1.0. Copyright (c) 2026 David Haz.

The components may be used, modified and published as part of an application, website or product, including commercially. They may not be sold, sublicensed or redistributed on their own, alone, in a bundle or as a ported version. The copyright notice and this permission notice must stay with the code. Full text: https://github.com/DavidHDev/react-bits/blob/main/LICENSE.md
