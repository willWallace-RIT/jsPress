# Double-Pack Unpack & Dispose Runtime (demo-mist + decompress.js)

A zero-dependency JavaScript/HTML runtime experiment built around double-packed compressed units (file-level container + per-function compressed payloads), unpack-and-dispose execution, a compressed call stack tracked by a live stack marker and shared globals, a folder/file converter for .js and .html, and a supplemental decompress.js script that can be loaded as a plain <script> tag with a ☰ Unpress hamburger drawer.
## Architecture Overview
 * Double-Pack Format (@DPFILE / @FN)
   * A packed file header (@DPFILE id=<id> fns=<fn1,fn2,...>) declares a file unit and its available functions without decompressing everything upfront.
   * Each function section (@FN name=<fnName>) holds its own compressed body payload so only the requested function needs to be decompressed when jumping into it.
 * Unpack & Dispose Execution
   * When jumping to (fileId, fnName), the runtime decompresses only that function into a temporary active buffer, runs it with a context API (args, globals, stackMarker, jumpForward, jumpBack), and clears/disposes the unpacked buffer in a finally block immediately afterward.
 * Compressed Stack + Live Marker + Globals
   * Return frames are stored as a compressed text payload rather than sitting permanently expanded as an array.
   * Jumping forward pushes a return frame onto the decompressed stack and re-compresses it; jumping back decompresses the stack, pops the top frame, re-compresses the remainder, and jumps to (returnFile, returnFn) with the return payload.
   * A lightweight stackMarker (depth, topFrame, lastAction) and globals object remain accessible without unpacking the entire stack history unless inspecting or popping frames.

Project Layout
├── index.html          # Browser workbench: runs demo-mist, inline/module toggle, folder-to-double-pack converter
├── codec.js            # Compression/decompression, @DPFILE builder/parser, JS/HTML converters, index.html generator
├── runtime.js          # DoublePackRuntime: unpack-and-dispose execution, compressed stack, jumpForward/jumpBack
├── decompress.js       # Supplemental hierarchy unpresser + plain <script> UMD wrapper + ☰ hamburger drawer
└── demo-mist/
    ├── index.js        # Registers demo-mist packed files & runs the multi-file demo sequence
    ├── age-channel.js  # Double-packed file: channelEntry & bookInspect
    └── gear-room.js    # Double-packed file: roomScan & alignGears

## Running Locally
Because index.html and demo-mist/*.js use ES module imports (type="module"), serve the directory over a local HTTP server rather than opening file:// directly:
`npx serve .`
## or
`python3 -m http.server 8080`

Open the local URL in a browser to:
 * Toggle between external codec.js / runtime.js modules and the inline fallback inside index.html.
 * Run the multi-file demo-mist sequence or step manually with Jump Forward and Jump Back.
 * Queue or pick .js and .html files, convert/index them into double-packed units, and generate/download a project index.html wired with jumpForward, jumpBack, and runFullDemoSequence.
Using decompress.js in index.html
decompress.js is wrapped for both ES module imports and classic <script> tags (UMD / globalThis), so you can drop it straight into an HTML page without type="module":
```
<script>
  window.__JS_PRESSED_HIERARCHY__ = {
    "rooms/tower.dp": "@DPFILE id=tower fns=inspectLever\n@FN name=inspectLever\napi.args.lever = 'raised';\nreturn { lever: api.args.lever };"
  };
</script>
<script src="decompress.js" data-auto-mount="true" data-button-label="☰ Unpress"></script>
```
## What decompress.js Provides
 * unpressHierarchy(source, options): Walks strings (@DPFILE or compressed/plain text), runtime instances with .files, arrays, or nested objects, decompressing every unit into an inspection report (hierarchyTree and unpressedFiles).
 * runUnpressedInspection(report, targetPath, fnName, args): Executes a specific unpressed function or combined unpressed file standalone for inspection without mutating the compressed call stack.
 * mountDecompressHamburger(getHierarchySource, options): Mounts a ☰ Unpress button and collapsible drawer to unpress the full hierarchy, browse files/functions, preview unpressed code, and run unpressed units on demand.
Design Trade-Offs & Notes
 * Best suited for discrete / turn-based / on-demand steps: Decompressing per function and compressing/decompressing stack frames adds per-jump CPU/allocation work, making it a better fit for state/room/menu/workflow jumps and low-storage experiments than tight real-time frame loops.
 * Runtime code evaluation: Executing unpacked strings via new Function(...) requires an environment and Content Security Policy (CSP) that permit dynamic function evaluation, and untrusted input should never be passed into it.
