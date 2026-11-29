// Step 1 of 2: lists every emoji (RGI "basic" ones) to /tmp/emoji-list.json. Step 2 (emoji_names.py) adds names -> src/data/emoji.json.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const b = require('regenerate-unicode-properties/Property_of_Strings/Basic_Emoji.js');
const list = [...(b.characters?.toArray?.() ?? []).map(c => String.fromCodePoint(c)), ...(b.strings ?? [])];
writeFileSync('/tmp/emoji-list.json', JSON.stringify(list));
console.log(list.length);
