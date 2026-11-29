# Step 2 of 2: adds searchable names to /tmp/emoji-list.json -> src/data/emoji.json  ([[emoji, "name words"], ...])
import json, unicodedata
EXTRA = {'🏋':'gym workout weights lift','🏃':'run running jog','🚴':'cycle bike','🧘':'yoga meditate calm','😴':'sleep','🛏':'bed sleep','💧':'water drink','🥗':'salad diet food healthy','🍔':'burger junk food','🍕':'pizza junk food','🍟':'fries junk food','🍺':'beer alcohol drink','🍷':'wine alcohol','🚭':'no smoking','📵':'phone no scroll','📖':'read book reading','✍':'write journal','💸':'money finance spend','💰':'money finance','🧹':'clean chores','🦷':'teeth brush','🪥':'toothbrush brush teeth','🧴':'lotion hair care skin','💇':'hair care','🧼':'wash soap','🚿':'shower','🌅':'morning sunrise','☕':'coffee tea','💊':'medicine pill vitamins','🧠':'brain learn','🎸':'guitar music practice','🎨':'art paint draw','💻':'computer laptop work code','🪴':'plant','🙏':'pray thanks gratitude','❤':'love heart','🚶':'walk','🏊':'swim','⚽':'football soccer','🏀':'basketball','🎾':'tennis'}
out = []
for e in json.load(open('/tmp/emoji-list.json')):
    base = e.replace('️','')
    cps = [c for c in base]
    if all(0x1F1E6 <= ord(c) <= 0x1F1FF for c in cps) and len(cps) == 2:
        name = 'flag'
    else:
        try: name = unicodedata.name(cps[0]).lower()
        except ValueError: continue
    if len(cps) > 1 and name != 'flag':
        try: name += ' ' + ' '.join(unicodedata.name(c).lower() for c in cps[1:] if c != '⃣')
        except ValueError: pass
    name = name.replace('-', ' ')
    out.append([e, (name + ' ' + EXTRA.get(base, '')).strip()])
json.dump(out, open('src/data/emoji.json','w'), ensure_ascii=False, separators=(',',':'))
print(len(out))
