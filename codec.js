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

/**
 * Packs a map of { [fnName]: plainSourceOrText } into a double-packed file string.
 * Each function body is compressed individually, and the outer file header records
 * the file id and available function names.
 */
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

/**
 * Parses a double-packed file string into its header and per-function compressed payloads
 * without decompressing any function bodies yet.
 */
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
