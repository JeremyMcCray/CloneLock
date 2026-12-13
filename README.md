# Mid Duel

An online 1v1 mid-lane duel for two human players: third-person hero shooter movement on a single MOBA lane
with trooper waves, soul orbs you confirm or deny by shooting them, a Guardian per side, a soul shop and three
original heroes. First to **2 kills**, or the first to destroy the enemy **Guardian**, wins.

It is a static site: plain HTML and ES modules, no build step, no server code. The two players connect
directly to each other over WebRTC.

## Deploy to GitHub Pages

1. Create a repository and put the contents of this folder in its root (`index.html` at the top level).
2. Push to `main`.
3. In the repository open **Settings > Pages**, set **Source** to **Deploy from a branch**, choose **main** and
   **/ (root)**, then save.
4. After a minute the game is live at `https://USER.github.io/REPO/`.

All URLs in the project are relative, so it works from that project subpath. The empty `.nojekyll` file tells
Pages to serve the files as they are.

## Invite a friend

1. Open the page and click **Create match**. You get a 5-letter room code and an invite link.
2. Send your friend the link (it is the page URL plus `#CODE`). Opening it joins automatically. They can also
   open the page, type the code and click **Join match**.
3. Both pick a hero (mirror picks are fine) and click **Ready**. A 5 second countdown starts the match.
4. Click the game once to capture the mouse.

The player who created the match is the host and plays amber. The guest plays teal. The host's browser runs
the match, so the host should have the better connection and keep the tab open.

## Controls

| Key | Action |
| --- | --- |
| WASD | Move |
| Mouse / LMB / R | Aim / fire / reload |
| Space | Jump, double jump (1 stamina), wall jump (free, once per airtime). Hold near your zipline to ride it |
| Shift | Dash (1 stamina). Jump late in a dash for a dash-jump (1 more stamina) |
| Ctrl or C | Crouch. Hold on a slope or at the end of a dash to slide. Shooting while sliding uses no ammo |
| Q | Light melee. Hold for a heavy melee |
| F | Parry |
| 1-4 | Abilities. Press 1, 2 or 3 to spend an ability point (at 0, 500 and 1,500 total souls). The ultimate unlocks at 3,000 |
| B | Shop, on your spawn platform only |
| Tab | Scoreboard |
| Esc | Menu. The match does not pause |

`Ctrl+W` closes a browser tab and a page cannot block it, so `C` is bound to crouch as well. The page asks for
confirmation before it closes during a match.

## Testing on one machine

- **Solo:** add `?solo=1` to the URL. A match starts with no opponent connected and the enemy hero stands idle
  at its Guardian.
- **Two windows:** serve the folder over HTTP (for example `python -m http.server`, then open
  `http://localhost:8000/`), create a match in one window and open the invite link in a second one. ES modules
  do not load from `file://`.

## Networking

- Signalling uses the public PeerJS cloud server. Game traffic then flows peer to peer.
- `CONFIG.net` in `js/config.js` holds the signalling `host`, `port`, `path`, `key` and the `iceServers` list.
  The list has two public STUN servers and one empty entry: fill in its `urls`, `username` and `credential` to
  add a TURN server. Without TURN, players behind strict or symmetric NATs may fail to connect.
- The host owns troopers, Guardians, orbs, pickups, health, damage, souls, purchases, score and the clock.
  Each player owns their own hero's movement and aim and detects their own hits, then sends hit claims to the
  host, which applies them after light checks on range, fire rate and cooldowns. There is no anti-cheat. It is
  meant for friends.
- Hero state is sent at 30 Hz and world snapshots at 20 Hz on an unordered, unreliable channel. Events such as
  hit claims, casts, purchases, kills and the match result use a reliable channel.
- If the connection drops, the match freezes for up to 30 seconds while the guest retries the same code. If the
  guest reloads the page with the invite link, they rejoin the match in progress.

## Files

| File | Contents |
| --- | --- |
| `index.html` | Page, HUD and menu markup, styles, import map |
| `js/config.js` | Every tunable number: heroes, abilities, items, troopers, Guardian, movement, netcode, map |
| `js/net.js` | PeerJS transport, room codes, protocol ids, reconnect, interpolation buffer |
| `js/input.js` | Keyboard, mouse, Pointer Lock |
| `js/physics.js` | Capsule vs box and ramp collision, step-up, raycasts, hit tests |
| `js/entities.js` | Arena geometry, host simulation, snapshot view, pooled bullets and particles |
| `js/heroes.js` | Hero models, local hero controller, remote hero, ability primitives |
| `js/shop.js` | Item stats, purchase rules, shop panel |
| `js/hud.js` | HUD, screens, synthesised audio |
| `js/main.js` | Match flow, fixed 60 Hz step, camera, glue |

Three.js 0.160.0 and PeerJS 1.5.4 load from pinned jsDelivr URLs in `index.html`. Everything else is generated
in code: geometry from primitives, textures on canvases, sound with WebAudio.

## Tuning

Change numbers in `js/config.js` and reload. Hero stats and ability values are under `heroes`, items under
`items`, movement under `move` and `stamina`, lane economy under `souls`, `waves` and `trooper`, the Guardian
under `guardian`. Sizes of purely decorative model parts stay next to the code that draws them.
