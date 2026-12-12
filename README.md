# Bikerace — Photoreal Edition

Standalone photorealistic 3D Bikerace game hosted on GitHub Pages (100% static, zero Vercel bandwidth/credits).

## Live Game
https://kprototype.github.io/bikerace-photoreal/

### Bikerace 2

[Play the lighter build](https://kprototype.github.io/bikerace-photoreal/bikerace2/) or jump straight into the [wet hairpin trial](https://kprototype.github.io/bikerace-photoreal/bikerace2/#hairpin&w=rain).

This version runs the same simulation and shares your local garage and ghosts with the full game. Pick a mode while it loads. It starts on Balanced with smaller models and textures, a shorter view distance and lighter reflections. The graphics quality setting is saved separately.

## Riding

Open the [garage](https://kprototype.github.io/bikerace-photoreal/bikerace2/#garage) and select a bike. Tap **Rev engine** or press **R** to hear the engine before equipping it. Each bike has its own firing pattern, redline and automatic gearbox. During the countdown, hold the throttle to rev on the grid. The number next to the speedometer shows the gear, and the bar below shows engine speed. **M** toggles sound.

Use the arrow keys or WASD for throttle, brake and steering. On a phone, rotate to landscape and use the steering pad. Lean takes a moment to build. Brake before a tight bend and roll the throttle back on as the bike straightens up. Tire scrub warns that the bike is starting to run wide. Post-Rain reduces grip and lengthens braking distances for riders and rivals.

Watch the front fork compress under braking and the rear settle on acceleration. The rider braces on the bars, shifts weight into corners and lifts off the seat on gravel. Each wheel follows the road separately. In a fall the bike and rider slide independently, with longer slides on wet pavement. A fallen rider must remount before a finish counts.

At racing speed, tuck in a few bike lengths behind another rider with the throttle open. Wind noise drops and the HUD shows your draft. Pull alongside while the draft is strong to carry a short slingshot into the pass.

## Hairpin trial and ghosts

From track select, choose **Emerald Ridge** in single-player and press **H** or tap **Hairpin trial**. The trial starts at 70 mph on the approach to a left hairpin. The clock runs through the apex, corner exit and timing line on the uphill straight. Press **Enter** or tap **Ride again** for another attempt. Use **O** or the weather button before a run to compare dry and wet conditions.

[Ride the dry trial](https://kprototype.github.io/bikerace-photoreal/#hairpin&w=sunny) · [Ride the wet trial](https://kprototype.github.io/bikerace-photoreal/#hairpin&w=rain)

Finish a solo race or trial to record a translucent, non-colliding personal-best ghost on this device. Full races compare the same track, difficulty and surface. Trials compare the same bike and surface. Sunny and Golden Hour share dry records. A change between wet and dry during a run turns off ghost scoring for that attempt. Existing race times, cash and garage saves still work. Older times have no recorded riding line.

## Running locally

Serve this directory with a static HTTP server and open it in a WebGL 2 browser. Run the simulation checks with `node tests/riding.test.cjs`.

Both versions are ready to serve without a build step. To regenerate the compact assets after changing the originals, use Node 24 from the repository root.

```sh
npm install --prefix /tmp/bikerace-assets --no-audit --no-fund gltfpack@1.3.0 meshoptimizer@1.3.0 sharp@0.35.6
NODE_PATH=/tmp/bikerace-assets/node_modules node scripts/pack-quick.cjs
```

The compact version uses the [meshoptimizer](https://github.com/zeux/meshoptimizer) decoder under its [MIT license](bikerace2/meshopt-LICENSE.md).

## Graphics Controls
On smaller screens, tap **Graphics** to open these controls.
- **Weather / Time of Day (`O` key or top-right button):** Sunny, Golden Hour, Post-Rain (wet asphalt & puddles)
- **Quality (`U` key or top-right button):** Ultra (4K shadows, 4x MSAA, live water reflections), High (60 fps desktop), Balanced (mobile/lightweight)
- **Compare (`I` key or top-right button):** Flip live between Photoreal and Original look
