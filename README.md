# Tide

A top-down beach you control by tilting your phone. Flat: about 2/3 sea, 1/3 sand, gentle waves. Tilt the top edge down and the tide goes out; tilt it up and the tide floods in. Left/right tilt slants the shoreline. The harder you tilt, the bigger and more frequent the waves.

- **Day**: clear blue water, white foam, sun glints.
- **Night**: bioluminescent "blue tears" — wave crests and the swash line glow cyan, and sparks stay glowing on the wet sand after the water drains.

Sound is synthesized live (Web Audio): a brown-noise rumble for distant surf plus a filtered white-noise wash that follows each wave's run-up and backwash.

## Run

Plain files, no build. Serve the folder over HTTP, e.g. `python3 -m http.server 8766 --directory tide`. Needs WebGL2.

Phone tilt needs HTTPS (iOS asks for motion permission on the first tap). On a computer, drag or use the arrow keys (space resets). Add `?night` to start in night mode.

## How it works

- The shoreline is the mean level (2/3 of the screen, moved by forward/back tilt) plus a swash curve per wave: fast run-up, slow drain, slight backwash overshoot. Tilt is smoothed so the water has some inertia.
- The run-up starts at exactly the speed the incoming bore arrives with (crest spacing = 6 × run-up height, run-up curve s = 1.5u − 0.5u³), so the broken wave visibly travels in from the surf zone and carries on up the sand instead of a push appearing in the shallows.
- Wave period is 7 s flat and shortens to ~2.5 s at full tilt; run-up height grows with tilt.
- Wet sand remembers the highest run-up per column and dries slowly.
- `main.js` runs the simulation and uploads the shoreline and wet-sand line per 6 px column as a small float texture; `shader.js` draws everything in one fragment shader:
  - Water colour from depth via per-channel absorption (red fades first). Depth grows non-linearly from the waterline, so the thin swash sheet is nearly clear and only deeper water turns turquoise, then azure.
  - The sand bed is refracted by small surface ripples (the big swell slope is damped so the bed does not smear) and lit by caustics that are strongest at mid depth.
  - Sun glints come from a low sun, so only steep ripple faces catch it; Fresnel adds sky reflection.
  - Foam has a life cycle. Its age is computed from the wave timing: swash foam dates from when the run-up reached that point, surf-zone foam from when the last breaker passed. Fresh foam is dense; as it ages, a domain-warped Voronoi lace thins out and breaks into patches. Foam moves with the run-up and is stretched into streaks by the backwash; thin residue is left on the sand and drains away. Under fresh foam the water is lightened by bubbles.
  - Night: foam emits cyan light that decays within about half a second, so the glow sits on the leading edge and breaking crests; small round sparks linger just behind the receding water.

## References

Ideas only, no code copied:
- [Crest ocean docs](https://crest.readthedocs.io/en/4.20/user/water-appearance.html): per-channel depth fog as the main shallow-water control; foam that is generated at breakers and in shallows, then fades over time.
- [Godot Foam Edge Water Shader](https://godotshaders.com/shader/foam-edge-water-shader/) (MIT): exponential transmittance so shallow water is see-through.
- [Max's Technical Art Blog, ocean waves shader](https://bitreal.github.io/Technical-Art-Blog/2026/03/04/ocean_waves_shader.html): split each wave's foam into front, tail and rollback.
- [Babylon.js forum: realistic surf on a beach](https://forum.babylonjs.com/t/suggestions-for-creating-realistic-surf-and-waves-crashing-on-a-beach/58664): drive the wave, receding foam and wet sand from the same timing, and give the backwash streaks of its own.
