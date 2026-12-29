# missions.js — how to wire it into index.html

`missions.js` is a self-contained add-on: five regional missions, one per animal, with a
HUD card, a gold beacon in the world, progress saved in `localStorage` and XP rewards.
It does not patch, wrap or re-render anything. It only reads the game's state and pushes
a few particles through the game's own `burst()`.

## 1. The only required change

Add one line to `index.html`, **after** the main game script and before `</body>`:

```html
<script src="missions.js"></script>
</body>
```

That is it. Load order matters: the file reads the main script's globals, so it must run
after them. It retries every 150 ms until they exist, so a small ordering slip will not
break the page.

Nothing else in `index.html` changes. No CSS, no markup, no new canvas.

## 2. What it touches

Read only:

| name | use |
| --- | --- |
| `G.state`, `G.form`, `G.hp`, `G.maxHp`, `G.xp`, `G.t` | mission logic and rewards |
| `P.x`, `P.z` | player position, distance to the region |
| `MOBS` | counting alive animals, spotting kills and hits |
| `SPECIES`, `SPECIES[sp].hp` | target HP for animals it spawns |
| `cam.yaw` | rotating the arrow on the card |
| `groundH(x,z)`, `WATER_Y`, `OBST` | picking a dry, clear spot to spawn on |
| `burst(x,y,z,v,col,life)` | the beacon and the completion ring |
| `toast(msg,ms)` | mission messages |

Written:

| name | write |
| --- | --- |
| `G.xp` | `+= mission.xp` on completion |
| `G.hp` | healed to `G.maxHp` on completion |
| `MOBS` | pushes up to 4 extra ordinary mobs per mission, and removes its own survivors when the mission closes |
| `localStorage['tahawol.missions.v1']` | `{done:{<id>:true}}` |

It never writes `G.state`, `G.form`, `G.dna`, `P`, the camera, or any DOM element the game
already owns. Its HUD is its own `#mcard` div inside `#hud`, styled by its own `<style>`.

## 3. The missions

| # | animal | place | objective | uses |
| --- | --- | --- | --- | --- |
| 1 | الذئب | وادي الذئب | اصطد 3 ذئاب | move + attack |
| 2 | الثعلب | تلال الثعالب | الثعلب بيهرب — اضربه 3 مرات | chase + attack |
| 3 | النمر | غابة النمر | اقتل نمر قبل ما الـ45 ثانية تخلص (the clock starts on the first hit) | attack under time |
| 4 | الدب | عرين الدب | اقتل دب وصحتك فوق النص | attack + retreat, HP management |
| 5 | الأسد | أرض الأسد | اقتل أسد وانت متحوّل لحيوان | transform + attack |

One mission is open at a time; finishing one opens the next after 2.4 s. When all five are
done the card reads "كل المهام خلصت".

A species' region is taken from where its king stands the first time that mission opens
(so it follows the real world, not a hard-coded coordinate). Radius is `RR = 20` world
units. To make a region hold its own animals, the mission spawns up to 4 ordinary mobs
there, keeps them inside the region (`herd()`), and tops the region back up if the player
empties it.

## 4. Optional hooks the main build can add

None of these are needed. If you want tighter integration later:

- **One mission line instead of two.** The game's own `#mission` pill still says
  "اقتل ملك الذئب". Either keep both (they read as "story goal" + "animal mission"), or
  call `setMission('')` once from the main build and let `#mcard` be the only mission text.
- **Persist in the save the game already has** instead of `localStorage`: expose the save
  object and point `SAVE_KEY` at it.
- **Let missions award DNA or unlock forms** — currently they award XP and a full heal only.
- **Region-aware spawning in the world builder.** Right now every mob is clamped to a
  33-unit radius (`if(wr>33){m.x*=33/wr;...}` in the mob update) and patrol targets are
  picked around the world origin, so all animals end up near the middle and the kings never
  reach the regions they spawn in. Raising that clamp to ~170 and picking patrol targets
  around the mob's own spawn point would let the five regions be far apart; `missions.js`
  needs no change for that, it reads the king's real position.

## 5. Debug / test API

```js
__missions.info        // {ready, err, active, prog, done, regions, card, cardVisible}
__missions.goto(3)     // jump straight to mission index 3 (0..4)
__missions.complete()  // finish the open mission
__missions.reset()     // clear progress and start again from mission 1
```

## 6. Tested

Played end to end on a local copy of the live page (390×844, headless Chrome, WebGL),
missions 1–5 completed by playing them with the game's own controls, ~20 fps, no JS errors,
progress survives a reload.
