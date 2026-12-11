import { darkPalette, lightPalette } from "../../src/ui/palette.ts";

export const mcpBrowserAppearance = `<style>html,body,#root{height:100%;margin:0}html{color-scheme:light dark}body{background:linear-gradient(160deg,${lightPalette.tripIntroduction},${lightPalette.background} 72%)}@media(prefers-color-scheme:dark){body{background:linear-gradient(160deg,${darkPalette.tripIntroduction},${darkPalette.background} 72%)}}#root{display:flex;flex-direction:column}</style>`;
