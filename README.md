# duk

A walkable 3D New York at night, in the browser. You are the duck. Quack at the ducks you pass, build a crew, dance.

Live at https://itsduk.fun

## Run it

It is a static site with no build step. Serve the folder and open it:

    npx serve .

## Controls

| | Phone | Computer |
|---|---|---|
| Move | left stick | WASD, Shift to run |
| Look | drag | mouse |
| Quack, dance, jump | buttons | Q, F, Space |
| Change camera angle | View | V |
| Flash camera | Cam | C |

## Files

- `main.js` loading, rendering, player, controls
- `city.js` buildings, billboards, wet streets, sky
- `light.js` city layout and street lighting
- `crowd.js` the duck swarm
- `traffic.js` cars and traffic lights
- `props.js` street furniture
- `audio.js` synthesised sound
- `models/`, `tex/` characters, cars and textures

three.js loads from a CDN. The walk, run, idle and dance clips come from the Mixamo characters in the three.js examples.
