# SHADOW PROTOCOL

An open-world spy thriller that runs in the browser, built with Three.js. You
play Ash Calder, an agent of the Directorate's Section Nine, sent to the
Riviera port town of Port Céleste to recover the KESTREL drive from the arms
broker Lucien Varga.

Everything is generated at runtime: the city, terrain, ocean, sky, vehicles,
characters, textures, music and sound effects. The project uses no external
art or audio files.

> This is an original game in the classic spy-thriller genre. It does not use
> any licensed characters, names, logos or music.

## Running it

```bash
npm install
npm run dev        # development server with hot reload
npm run build      # production build into dist/
npm run preview    # serve the production build
npm run build:cdn  # small build into dist-cdn/ that loads Three.js and the
                   # post-processing libraries from jsDelivr via an import map
```

Open the printed URL in a recent desktop browser (Chrome, Edge or Firefox),
ideally on a machine with a dedicated GPU. Click the game to capture the mouse.

## Controls

| Action | Keyboard / mouse | Gamepad |
| --- | --- | --- |
| Move | W A S D | Left stick |
| Look | Mouse | Right stick |
| Sprint | Shift | LB |
| Jump | Space | A |
| Crouch | C | R3 |
| Aim | Right mouse or Q | LT |
| Fire | Left mouse | RT |
| Reload | R | X |
| Enter / exit or hijack a car | F | Y |
| Interact (hold) | E | B |
| Drive | W/S throttle and brake, A/D steer, Space handbrake | Left stick, RT/LT |
| Change time of day | T | — |
| Cinematic camera | V | — |
| Hide the HUD | H | — |
| Pause | Esc or P | Start |

## Story mission: "Kestrel"

1. Head for the Grand Casino and meet your contact, Isabeau.
2. Take the silver GT to the Route des Crêtes.
3. Infiltrate Varga's hillside villa, past the guards.
4. Crack the safe in the study pavilion: hold E.
5. Escape to the marina, where the extraction boat is waiting.

Free Roam opens the whole town without the mission.

## Graphics

- Physically based materials with procedural albedo, normal, roughness and
  emissive maps
- Sun shadows that follow the player with texel snapping (4K maps on High and Ultra)
- N8AO ambient occlusion, mipmap bloom, ACES filmic tone mapping, SMAA,
  chromatic aberration, a film grade with split toning, vignette and grain,
  and depth of field in cutscenes
- Height fog with sun in-scattering and aerial perspective, patched into every
  material
- Gerstner-wave ocean with planar reflections, depth-tinted shallows, shoreline
  foam, subsurface tint and sun glitter
- Physical sky with clouds, stars and moon, image-based lighting regenerated as
  the time of day changes (golden hour, blue hour, midnight, noon)
- Night-time city: lit windows, street lamps with light pools, dynamic lights,
  and a lighthouse beam
- Instanced foliage that moves in the wind: palms, stone pines, cypresses and
  maquis scrub

Quality presets (Ultra, High, Medium, Low) are in the main menu and the pause
menu, and the choice is saved.

## Code layout

```
src/
  core/      renderer and post-processing, shader patches, procedural textures,
             noise, collision, input, audio
  world/     layout and terrain, sky, ocean, city, vegetation, props
  entities/  humanoid rig and animation, player and camera, NPCs, vehicles
  game/      mission script, combat effects
  ui/        HUD, minimap, styles
  main.js    game loop, menus, cutscenes
```
