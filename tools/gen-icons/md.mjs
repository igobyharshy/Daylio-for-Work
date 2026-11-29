// Builds src/data/mdIcons.json: every Material icon (filled + outlined) from react-icons as raw SVG inner markup.
// Run: node tools/gen-icons/md.mjs   (only needed when react-icons is upgraded)
import * as md from 'react-icons/md';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
const out = {};
for (const [name, C] of Object.entries(md)) {
  if (!/^Md[A-Z]/.test(name) || /^Md(Round|Sharp|TwoTone)/.test(name)) continue;
  const svg = renderToStaticMarkup(createElement(C));
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '').replace('<path fill="none" d="M0 0h24v24H0z"></path>', '').replace(/><\/path>/g, '/>').replace(/<path d=/g, '<path d=');
  if (inner) out[name.slice(2)] = inner;
}
writeFileSync(new URL('../../src/data/mdIcons.json', import.meta.url), JSON.stringify(out));
console.log(Object.keys(out).length, 'icons');
