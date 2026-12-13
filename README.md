# Tide

A top-down beach you control by tilting your phone. Flat: about 2/3 sea, 1/3 sand, gentle waves. Tilt the top edge down and the tide goes out; tilt it up and the tide floods in. Left/right tilt slants the shoreline. The harder you tilt, the bigger and more frequent the waves.

- **Day**: clear blue water, white foam, sun glints.
- **Night**: bioluminescent "blue tears": water that was just churned up by breaking or fast swash glows cyan for about half a second, with sparks in it.

Sound is synthesized live (Web Audio): a brown-noise rumble for distant surf plus a filtered white-noise wash timed to each wave's arrival.

## Run

Plain files, no build. Serve the folder over HTTP, e.g. `python3 -m http.server 8766 --directory tide`. Needs WebGL2 with float render targets (`EXT_color_buffer_float`).

Phone tilt needs HTTPS (iOS asks for motion permission on the first tap). On a computer, drag or use the arrow keys (space resets). Add `?night` to start in night mode.

## How it works

The waves are a real-time shallow-water simulation on the GPU, so they travel in from offshore, slow down and steepen in the shallows, break, run up the sand and drain back.

- **Grid**: 96 columns of 0.3 m cells across the screen, rows down to the beach; x wraps. The seabed has a sandbar, a steeper beach face and small cusps (`bedHeight` in `shader.js`).
- **Water** (`FLUX` and `DEPTH` passes): virtual-pipe method. Each cell keeps an outflow to its four neighbours, accelerated by the surface height difference and limited so a cell never gives away more water than it holds; this is what makes wet/dry run-up stable. Bottom friction and depth-limited breaking (crest above the mean > ~0.3 × depth) take energy out of the wave.
- **Wave maker**: the top 12 rows are relaxed toward two swells of slightly different period, so waves come in sets.
- **Tilt**: forward/back raises or lowers the sea level and adds a body force that piles water up the beach or pulls it out; sideways drives an along-shore current. More tilt also means bigger, shorter-period swells.
- **Foam**: lives in the simulation state. Breaking and fast swash create it, the flow carries it (semi-Lagrangian advection) and it decays, faster once stranded on dry sand. It is drawn as a thin bright line on freshly breaking crests, followed by irregular vein-like filaments (domain-warped ridged noise with fine grain) stretched into cross-shore streaks, thicker and merged when fresh, thin and patchy when old, and slightly translucent moved by the local water velocity (two flow-map phases cross-faded so the pattern never stretches).
- **Rendering** (`VIEW`): per-channel depth absorption so the bed vanishes below ~0.3 m and only the swash sheet is see-through; grey-green turbidity only where the nearshore water was just stirred by breaking; caustics only in the thin swash; Fresnel sky reflection and a low-sun highlight. Wet sand darkens and dries over ~10 s based on time since each cell was last wet.
- State textures are RGBA32F because half floats cannot hold the tiny per-step depth changes at 3 m depth; 32-bit floats are not filterable on many phones, so the shaders interpolate by hand.

## References

Ideas only, no code copied:
- [Aerial drone footage of a sand beach (YouTube)](https://www.youtube.com/watch?v=-U5_GOl4Uhc): visual target for the opaque teal water, sandy turbidity in the surf, the wide two-band surf zone, foam residue drawn into cross-shore streaks and the tan sand.
- Mei, Decaudin, Hu, *Fast Hydraulic Erosion Simulation and Visualization on GPU* (2007): the virtual-pipe shallow-water scheme used for the water.
- Vlachos, *Water Flow in Portal 2* (SIGGRAPH 2010): two-phase flow-map cross-fade used to move the foam texture.
- [Crest ocean docs](https://crest.readthedocs.io/en/4.20/user/water-appearance.html): per-channel depth fog as the main shallow-water control; foam that is generated at breakers and in shallows, then fades over time.
- [Godot Foam Edge Water Shader](https://godotshaders.com/shader/foam-edge-water-shader/) (MIT): exponential transmittance so shallow water is see-through.
