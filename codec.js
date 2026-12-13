// codec.js
export function compressBlock(input) {
  if (typeof input !== "string" || input.length === 0) {
    return "";
  }

  let out = "";
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    let run = 1;

    while (
      i + run < input.length &&
      input[i + run] === ch &&
      run < 9999
    ) {
      run++;
    }

    const safeChar = ch === "~" ? "~~" : ch;
    if (run >= 4) {
      out += `~${run}:${safeChar}`;
    } else {
      out += safeChar.repeat(run);
    }

    i += run;
  }

  return out;
}

export function decompressBlock(encoded) {
  if (typeof encoded !== "string" || encoded.length === 0) {
    return "";
  }

  let out = "";
  let i = 0;

  while (i < encoded.length) {
    if (encoded[i] === "~") {
      if (encoded[i + 1] === "~") {
        out += "~";
        i += 2;
        continue;
      }

      const colonIdx = encoded.indexOf(":", i + 1);
      if (colonIdx === -1) {
        throw new Error(`Malformed compressed token at offset ${i}`);
      }

      const count = Number(encoded.slice(i + 1, colonIdx));
      const target = encoded[colonIdx + 1];

      if (!Number.isFinite(count) || count < 1 || target === undefined) {
        throw new Error(`Invalid run count at offset ${i}`);
      }

      out += target.repeat(count);
      i = colonIdx + 2;
    } else {
      out += encoded[i];
      i++;
    }
  }

  return out;
}

export function buildDoublePackedFile(fileId, functionsMap, compressor = compressBlock) {
  const entries = Object.entries(functionsMap);
  const fnNames = entries.map(([name]) => name).join(",");
  const lines = [`@DPFILE id=${fileId} fns=${fnNames}`];

  for (const [fnName, bodyText] of entries) {
    const packedFn = compressor(String(bodyText));
    lines.push(`@FN name=${fnName}`);
    lines.push(packedFn);
  }

  return lines.join("\n");
}

export function parseDoublePackedFile(packedFileText) {
  const normalized = String(packedFileText).replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  if (!lines[0] || !lines[0].startsWith("@DPFILE ")) {
    throw new Error("Invalid double-packed file: missing @DPFILE header.");
  }

  const headerTokens = lines[0].slice("@DPFILE ".length).trim().split(/\s+/);
  const meta = {};
  for (const tok of headerTokens) {
    const eq = tok.indexOf("=");
    if (eq !== -1) {
      meta[tok.slice(0, eq)] = tok.slice(eq + 1);
    }
  }

  if (!meta.id) {
    throw new Error("Invalid double-packed file: missing file id.");
  }

  const fns = new Map();
  let currentFn = null;
  let buf = [];

  const flushFn = () => {
    if (currentFn) {
      fns.set(currentFn, buf.join("\n"));
      currentFn = null;
      buf = [];
    }
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("@FN ")) {
      flushFn();
      const nameMatch = line.slice("@FN ".length).trim().match(/^name=([^\s]+)/);
      if (!nameMatch) {
        throw new Error(`Malformed @FN header at line ${i + 1}`);
      }
      currentFn = nameMatch[1];
    } else if (currentFn !== null) {
      buf.push(line);
    }
  }
  flushFn();

  return {
    fileId: meta.id,
    declaredFns: meta.fns ? meta.fns.split(",").filter(Boolean) : Array.from(fns.keys()),
    fns,
  };
}

export function sanitizeFileId(filePath) {
  return String(filePath || "unit")
    .replace(/\\/g, "/")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "") || "unit";
}

/**
 * Extracts named JS functions when possible, and always includes an `entry`
 * runner so any .js file can be executed via the runtime.
 */
export function convertJsSourceToFunctions(sourceCode) {
  const fns = {};
  const fnRegex = /function\s+([a-zA-Z0-9_$]+)\s*\(([^)]*)\)\s*\{/g;
  let match;
  const foundNames = [];

  while ((match = fnRegex.exec(sourceCode)) !== null) {
    const fnName = match[1];
    const params = match[2];
    const bodyStart = fnRegex.lastIndex;
    let depth = 1;
    let i = bodyStart;

    while (i < sourceCode.length && depth > 0) {
      if (sourceCode[i] === "{") depth++;
      else if (sourceCode[i] === "}") depth--;
      i++;
    }

    if (depth === 0) {
      const innerBody = sourceCode.slice(bodyStart, i - 1);
      fns[fnName] = [
        `const __fn = new Function(${JSON.stringify(
          params.split(",").map((p) => p.trim()).filter(Boolean)
        )}, ${JSON.stringify(innerBody)});`,
        `const out = __fn(...(Array.isArray(api.args.fnArgs) ? api.args.fnArgs : []));`,
        `return { output: out ?? "Executed ${fnName}" };`,
      ].join("\n");
      foundNames.push(fnName);
    }
  }

  fns.entry = [
    `const __runner = new Function("api", ${JSON.stringify(sourceCode)});`,
    `const res = __runner(api);`,
    `return { output: res ?? "JS entry executed", discoveredFns: ${JSON.stringify(foundNames)} };`,
  ].join("\n");

  return { fns, discoveredFns: foundNames };
}

/**
 * Converts an .html file into double-packed functions:
 * - `renderHtml`: injects/returns the unpacked HTML markup and sets globals.lastHtml
 * - `extractText`: strips tags to return readable text summary
 */
export function convertHtmlSourceToFunctions(htmlSource) {
  const escapedHtml = JSON.stringify(String(htmlSource));
  return {
    renderHtml: [
      `const html = ${escapedHtml};`,
      `api.globals.lastHtml = html;`,
      `return { output: html, fileType: "html" };`,
    ].join("\n"),
    extractText: [
      `const plain = ${escapedHtml}.replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim();`,
      `return { output: plain, fileType: "html-text" };`,
    ].join("\n"),
  };
}

/**
 * Indexes an array of { path, content } items (.js and .html) into double-packed
 * files and an index table.
 */
export function indexFilesToDoublePack(files, compressor = compressBlock) {
  const index = [];
  const packedFiles = [];

  for (const file of files) {
    const cleanPath = String(file.path || "untitled.js").replace(/\\/g, "/");
    const lowerPath = cleanPath.toLowerCase();
    const fileId = sanitizeFileId(cleanPath);
    const content = String(file.content || "");

    let fnMap;
    let fileType = "text";
    let discoveredFns = [];

    if (lowerPath.endsWith(".html") || lowerPath.endsWith(".htm")) {
      fileType = "html";
      fnMap = convertHtmlSourceToFunctions(content);
      discoveredFns = Object.keys(fnMap);
    } else if (lowerPath.endsWith(".js") || lowerPath.endsWith(".mjs")) {
      fileType = "js";
      const converted = convertJsSourceToFunctions(content);
      fnMap = converted.fns;
      discoveredFns = converted.discoveredFns;
    } else {
      fnMap = {
        readContent: `return { output: ${JSON.stringify(content)}, fileType: ${JSON.stringify(fileType)} };`,
      };
      discoveredFns = ["readContent"];
    }

    const packedText = buildDoublePackedFile(fileId, fnMap, compressor);
    const fnNames = Object.keys(fnMap);

    packedFiles.push({
      path: cleanPath,
      fileId,
      fileType,
      fnNames,
      packedText,
    });

    index.push({
      path: cleanPath,
      fileId,
      fileType,
      defaultFn: fnNames[0],
      fns: fnNames,
      discoveredFns,
      packedBytes: packedText.length,
    });
  }

  return {
    indexedAt: new Date().toISOString(),
    fileCount: packedFiles.length,
    index,
    packedFiles,
  };
}

/**
 * Generates a standalone index.html for the newly indexed project that includes
 * jumpForward, jumpBack, and runFullDemoSequence plus the packed files.
 */
export function generateProjectIndexHtml(indexedBundle, title = "Generated Double-Pack Project") {
  const safeTitle = String(title).replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const serializedBundle = JSON.stringify(indexedBundle).replace(/<\/script/gi, "<\\/script");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: monospace; background: #101318; color: #e6edf3; margin: 20px; }
    button { background: #1f4e8c; color: #fff; border: 1px solid #3c78c8; padding: 8px 12px; margin-right: 8px; border-radius: 6px; cursor: pointer; }
    input, select { background: #0b0e13; color: #e6edf3; border: 1px solid #2d3643; padding: 7px; border-radius: 6px; }
    pre { background: #0b0e13; border: 1px solid #2d3643; padding: 12px; border-radius: 6px; white-space: pre-wrap; max-height: 320px; overflow: auto; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 14px; }
  </style>
</head>
<body>
  <h2>${safeTitle}</h2>
  <div class="controls">
    <button id="btnRunFullDemo">Run Full Demo Sequence</button>
    <button id="btnJumpForward">Jump Forward</button>
    <button id="btnJumpBack">Jump Back (Unpack Stack)</button>
    <select id="targetFileSelect"></select>
    <input id="targetFnInput" placeholder="fnName" />
  </div>
  <h3>Index &amp; Stack State</h3>
  <pre id="output"></pre>
  <h3>Rendered HTML / Output Preview</h3>
  <div id="htmlPreview" style="border:1px dashed #3c78c8;padding:10px;border-radius:6px;background:#151a22;"></div>

  <script type="module">
    import { decompressBlock, parseDoublePackedFile } from "./codec.js";
    import { DoublePackRuntime } from "./runtime.js";

    const PROJECT_BUNDLE = ${serializedBundle};
    const runtime = new DoublePackRuntime({
      decompress: decompressBlock,
      globals: { projectTitle: ${JSON.stringify(title)}, indexedAt: PROJECT_BUNDLE.indexedAt }
    });

    for (const pf of PROJECT_BUNDLE.packedFiles) {
      runtime.registerPackedFile(pf.packedText);
    }

    const selectEl = document.getElementById("targetFileSelect");
    const fnInputEl = document.getElementById("targetFnInput");
    const outputEl = document.getElementById("output");
    const previewEl = document.getElementById("htmlPreview");

    for (const item of PROJECT_BUNDLE.index) {
      const opt = document.createElement("option");
      opt.value = item.fileId;
      opt.textContent = \`\${item.path} (\${item.fileId})\`;
      selectEl.appendChild(opt);
    }

    function syncFnDefault() {
      const entry = PROJECT_BUNDLE.index.find((i) => i.fileId === selectEl.value);
      if (entry) fnInputEl.value = entry.defaultFn || "entry";
    }
    selectEl.addEventListener("change", syncFnDefault);
    syncFnDefault();

    function renderState(lastEvent) {
      outputEl.textContent = JSON.stringify({
        lastEvent,
        stackMarker: runtime.stackMarker,
        globals: { ...runtime.globals, lastHtml: runtime.globals.lastHtml ? "[HTML stored]" : undefined },
        index: PROJECT_BUNDLE.index,
        traceTail: runtime.traceLog.slice(-12)
      }, null, 2);
      if (runtime.globals.lastHtml) {
        previewEl.innerHTML = runtime.globals.lastHtml;
      }
    }

    async function jumpForward(fileId, fnName, args = {}) {
      const res = await runtime.jumpForward(fileId, fnName, {
        args,
        returnFile: selectEl.value,
        returnFn: fnInputEl.value.trim() || "entry"
      });
      renderState({ action: "jumpForward", fileId, fnName, res });
      return res;
    }

    async function jumpBack(payload = {}) {
      const res = await runtime.jumpBack(payload);
      renderState({ action: "jumpBack", res });
      return res;
    }

    async function runFullDemoSequence() {
      const steps = [];
      for (const item of PROJECT_BUNDLE.index) {
        const fn = item.defaultFn || "entry";
        const r = await runtime.jumpForward(item.fileId, fn, {
          args: { sequenceRun: true },
          returnFile: PROJECT_BUNDLE.index[0].fileId,
          returnFn: PROJECT_BUNDLE.index[0].defaultFn || "entry"
        });
        steps.push({ fileId: item.fileId, fn, output: r?.output });
      }
      const backRes = await runtime.jumpBack({ completedSequence: true });
      renderState({ action: "runFullDemoSequence", steps, backRes });
      return { steps, backRes };
    }

    window.jumpForward = jumpForward;
    window.jumpBack = jumpBack;
    window.runFullDemoSequence = runFullDemoSequence;

    document.getElementById("btnJumpForward").addEventListener("click", () => {
      jumpForward(selectEl.value, fnInputEl.value.trim() || "entry", { manual: true });
    });
    document.getElementById("btnJumpBack").addEventListener("click", () => {
      jumpBack({ manualBack: true });
    });
    document.getElementById("btnRunFullDemo").addEventListener("click", () => {
      runFullDemoSequence();
    });

    renderState({ action: "loaded", files: PROJECT_BUNDLE.fileCount });
  </script>
</body>
</html>`;
}
