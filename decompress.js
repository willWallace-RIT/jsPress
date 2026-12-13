// decompress.js — Works as a plain <script src="decompress.js"></script> OR as an ES module
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(root);
  } else if (typeof define === "function" && define.amd) {
    define([], function () {
      return factory(root);
    });
  } else {
    var api = factory(root);
    root.DecompressHierarchy = api;
    root.JSPressedDecompress = api;
    autoInitFromDom(root, api);
  }

  function autoInitFromDom(win, lib) {
    if (!win || !win.document) return;
    var doc = win.document;

    function boot() {
      var scripts = doc.getElementsByTagName("script");
      var targetScript = null;
      for (var i = scripts.length - 1; i >= 0; i--) {
        var srcAttr = scripts[i].getAttribute("src") || "";
        if (srcAttr.indexOf("decompress.js") !== -1) {
          targetScript = scripts[i];
          break;
        }
      }

      var autoMountAttr =
        targetScript && targetScript.getAttribute("data-auto-mount");
      var globalSource =
        win.__JS_PRESSED_HIERARCHY__ ||
        win.__BETTER_JS_PRESSED__ ||
        win.__RUNTIME__ ||
        null;

      if (autoMountAttr === "true" || (autoMountAttr !== "false" && globalSource)) {
        lib.mountDecompressHamburger(function () {
          return (
            win.__JS_PRESSED_HIERARCHY__ ||
            win.__BETTER_JS_PRESSED__ ||
            win.__RUNTIME__ ||
            {}
          );
        }, {
          buttonLabel:
            (targetScript && targetScript.getAttribute("data-button-label")) ||
            "☰ Unpress"
        });
      }
    }

    if (doc.readyState === "loading") {
      doc.addEventListener("DOMContentLoaded", boot);
    } else {
      boot();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  function fallbackDecompressBlock(encoded) {
    if (typeof encoded !== "string" || encoded.length === 0) return "";
    var out = "";
    var i = 0;
    while (i < encoded.length) {
      if (encoded[i] === "~") {
        if (encoded[i + 1] === "~") {
          out += "~";
          i += 2;
        } else {
          var colonIdx = encoded.indexOf(":", i + 1);
          if (colonIdx === -1) {
            throw new Error("Malformed compressed token at offset " + i);
          }
          var count = Number(encoded.slice(i + 1, colonIdx));
          var target = encoded[colonIdx + 1];
          if (!isFinite(count) || count < 1 || target === undefined) {
            throw new Error("Invalid run count at offset " + i);
          }
          var repeated = "";
          for (var r = 0; r < count; r++) repeated += target;
          out += repeated;
          i = colonIdx + 2;
        }
      } else {
        out += encoded[i];
        i++;
      }
    }
    return out;
  }

  function fallbackParseDoublePackedFile(packedFileText) {
    var normalized = String(packedFileText).replace(/\r\n/g, "\n");
    var lines = normalized.split("\n");
    if (!lines[0] || lines[0].indexOf("@DPFILE ") !== 0) {
      throw new Error("Invalid double-packed file: missing @DPFILE header.");
    }
    var tokens = lines[0].slice("@DPFILE ".length).trim().split(/\s+/);
    var meta = {};
    for (var t = 0; t < tokens.length; t++) {
      var eq = tokens[t].indexOf("=");
      if (eq !== -1) {
        meta[tokens[t].slice(0, eq)] = tokens[t].slice(eq + 1);
      }
    }
    if (!meta.id) {
      throw new Error("Invalid double-packed file: missing file id.");
    }

    var fns = {};
    var fnOrder = [];
    var currentFn = null;
    var buf = [];

    function flushFn() {
      if (currentFn !== null) {
        fns[currentFn] = buf.join("\n");
        fnOrder.push(currentFn);
        currentFn = null;
        buf = [];
      }
    }

    for (var i = 1; i < lines.length; i++) {
      var line = lines[i];
      if (line.indexOf("@FN ") === 0) {
        flushFn();
        var match = line.slice("@FN ".length).trim().match(/^name=([^\s]+)/);
        if (!match) {
          throw new Error("Malformed @FN header at line " + (i + 1));
        }
        currentFn = match[1];
      } else if (currentFn !== null) {
        buf.push(line);
      }
    }
    flushFn();

    return {
      fileId: meta.id,
      fns: fns,
      fnOrder: fnOrder
    };
  }

  function resolveDecompress(options) {
    if (options && typeof options.decompress === "function") {
      return options.decompress;
    }
    if (root && root.JSCodec && typeof root.JSCodec.decompressBlock === "function") {
      return root.JSCodec.decompressBlock;
    }
    return fallbackDecompressBlock;
  }

  function resolveParseDoublePacked(options) {
    if (options && typeof options.parseDoublePackedFile === "function") {
      return options.parseDoublePackedFile;
    }
    if (
      root &&
      root.JSCodec &&
      typeof root.JSCodec.parseDoublePackedFile === "function"
    ) {
      return root.JSCodec.parseDoublePackedFile;
    }
    return fallbackParseDoublePackedFile;
  }

  function getFnEntries(fnsContainer) {
    if (!fnsContainer) return [];
    if (typeof fnsContainer.entries === "function") {
      return Array.from(fnsContainer.entries());
    }
    return Object.keys(fnsContainer).map(function (k) {
      return [k, fnsContainer[k]];
    });
  }

  function unpressHierarchy(source, options) {
    options = options || {};
    var decompress = resolveDecompress(options);
    var parsePacked = resolveParseDoublePacked(options);
    var unpressedFiles = {};
    var hierarchyTree = [];

    function walkNode(node, virtualPath) {
      if (!node) return;

      if (typeof node === "string") {
        var trimmed = node.replace(/^\s+/, "");
        if (trimmed.indexOf("@DPFILE ") === 0) {
          var parsed = parsePacked(node);
          var fnEntries = {};
          var fnNames = [];
          var pairs = getFnEntries(parsed.fns);
          var combinedParts = [];

          for (var p = 0; p < pairs.length; p++) {
            var fnName = pairs[p][0];
            var packedPayload = pairs[p][1];
            var plainFn = decompress(packedPayload);
            fnEntries[fnName] = plainFn;
            fnNames.push(fnName);
            combinedParts.push("// --- @FN " + fnName + " ---\n" + plainFn);
          }

          var fileKey = virtualPath + "/" + parsed.fileId;
          unpressedFiles[fileKey] = {
            fileId: parsed.fileId,
            format: "double-packed-js-pressed",
            functions: fnEntries,
            combinedSource: combinedParts.join("\n\n")
          };

          hierarchyTree.push({
            path: fileKey,
            kind: "dpfile",
            functions: fnNames
          });
          return;
        }

        var plainText = decompress(node);
        unpressedFiles[virtualPath] = {
          fileId: virtualPath,
          format: "text-or-unit",
          functions: { main: plainText },
          combinedSource: plainText
        };
        hierarchyTree.push({
          path: virtualPath,
          kind: "text",
          functions: ["main"]
        });
        return;
      }

      if (node.files && typeof node.files.entries === "function") {
        var filePairs = Array.from(node.files.entries());
        for (var f = 0; f < filePairs.length; f++) {
          var fileId = filePairs[f][0];
          var parsedFile = filePairs[f][1];
          var entries = {};
          var names = [];
          var innerPairs = getFnEntries(parsedFile.fns);
          var parts = [];

          for (var k = 0; k < innerPairs.length; k++) {
            var name = innerPairs[k][0];
            var payload = innerPairs[k][1];
            var unpressed = decompress(payload);
            entries[name] = unpressed;
            names.push(name);
            parts.push("// --- @FN " + name + " ---\n" + unpressed);
          }

          var key = virtualPath + "/" + fileId;
          unpressedFiles[key] = {
            fileId: fileId,
            format: "runtime-dpfile",
            functions: entries,
            combinedSource: parts.join("\n\n")
          };
          hierarchyTree.push({
            path: key,
            kind: "runtime-file",
            functions: names
          });
        }
        return;
      }

      if (Array.isArray(node)) {
        for (var idx = 0; idx < node.length; idx++) {
          var item = node[idx];
          var childLabel =
            item && typeof item === "object" && (item.path || item.fileId || item.id)
              ? String(item.path || item.fileId || item.id)
              : "item_" + idx;
          var childPayload =
            item && typeof item === "object" && typeof item.packedText === "string"
              ? item.packedText
              : item;
          walkNode(childPayload, virtualPath + "/" + childLabel);
        }
        return;
      }

      if (typeof node === "object") {
        var keys = Object.keys(node);
        for (var i = 0; i < keys.length; i++) {
          var prop = keys[i];
          walkNode(node[prop], virtualPath + "/" + prop);
        }
      }
    }

    walkNode(source, options.rootLabel || "better-js-pressed");

    return {
      unpressedAt: new Date().toISOString(),
      totalUnpressedUnits: Object.keys(unpressedFiles).length,
      hierarchyTree: hierarchyTree,
      unpressedFiles: unpressedFiles
    };
  }

  function runUnpressedInspection(unpressedReport, targetPath, fnName, args) {
    var entry = unpressedReport && unpressedReport.unpressedFiles[targetPath];
    if (!entry) {
      return Promise.reject(
        new Error("Unpressed target not found: " + targetPath)
      );
    }

    var codeToRun =
      fnName && entry.functions && Object.prototype.hasOwnProperty.call(entry.functions, fnName)
        ? entry.functions[fnName]
        : entry.combinedSource;

    var inspectApi = {
      mode: "unpressed-inspection",
      targetPath: targetPath,
      fnName: fnName || "combined",
      args: args || {}
    };

    try {
      var runner = new Function("api", '"use strict";\n' + codeToRun);
      var output = runner(inspectApi);
      return Promise.resolve({
        targetPath: targetPath,
        fnName: fnName || "combined",
        source: codeToRun,
        output: output
      });
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function escapeHtmlAttr(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function mountDecompressHamburger(getHierarchySource, options) {
    if (typeof document === "undefined") return null;
    options = options || {};

    var styleId = "js-pressed-hamburger-style";
    if (!document.getElementById(styleId)) {
      var style = document.createElement("style");
      style.id = styleId;
      style.textContent =
        ".jp-hamburger-btn{position:fixed;top:14px;right:14px;z-index:9999;background:#1d2533;color:#e6edf3;border:1px solid #3b485e;border-radius:6px;padding:8px 12px;font-family:monospace;font-size:13px;cursor:pointer}" +
        ".jp-hamburger-btn:hover{background:#283447}" +
        ".jp-drawer{position:fixed;top:52px;right:14px;width:min(520px,calc(100vw - 28px));max-height:calc(100vh - 70px);overflow:auto;z-index:9998;background:#12161f;color:#e6edf3;border:1px solid #303c50;border-radius:8px;padding:14px;font-family:monospace;font-size:12px;box-shadow:0 12px 32px rgba(0,0,0,.55);display:none}" +
        ".jp-drawer.open{display:flex;flex-direction:column;gap:10px}" +
        ".jp-drawer-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}" +
        ".jp-drawer select,.jp-drawer button{background:#1a2130;color:#e6edf3;border:1px solid #354257;border-radius:5px;padding:6px 9px;font-family:inherit;font-size:12px;cursor:pointer}" +
        ".jp-drawer button.primary{background:#1f4e8c;border-color:#3c78c8}" +
        ".jp-drawer pre{margin:0;background:#0b0e14;border:1px solid #252f3f;border-radius:6px;padding:10px;max-height:240px;overflow:auto;white-space:pre-wrap;word-break:break-word}";
      document.head.appendChild(style);
    }

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jp-hamburger-btn";
    btn.setAttribute("aria-label", "Toggle Unpress Hierarchy Menu");
    btn.textContent = options.buttonLabel || "☰ Unpress";

    var drawer = document.createElement("div");
    drawer.className = "jp-drawer";
    drawer.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;">' +
      "<strong>JS-Pressed Hierarchy Unpresser</strong>" +
      '<span id="jpUnpressSummary" style="color:#7ee787;">Idle</span>' +
      "</div>" +
      '<div class="jp-drawer-row">' +
      '<button type="button" class="primary" id="jpBtnUnpressAll">Unpress Entire Hierarchy</button>' +
      '<button type="button" id="jpBtnRunUnpressed">Run Selected Unpressed</button>' +
      "</div>" +
      '<div class="jp-drawer-row">' +
      '<select id="jpFileSelect" style="flex:1;"></select>' +
      '<select id="jpFnSelect"></select>' +
      "</div>" +
      '<pre id="jpCodePreview">Click "Unpress Entire Hierarchy" to inspect unpressed source.</pre>' +
      '<pre id="jpRunOutput">Inspection execution output will appear here.</pre>';

    document.body.appendChild(btn);
    document.body.appendChild(drawer);

    var latestReport = null;
    var fileSelect = drawer.querySelector("#jpFileSelect");
    var fnSelect = drawer.querySelector("#jpFnSelect");
    var codePreview = drawer.querySelector("#jpCodePreview");
    var runOutput = drawer.querySelector("#jpRunOutput");
    var summaryEl = drawer.querySelector("#jpUnpressSummary");

    function syncFunctionsForSelectedFile() {
      if (!latestReport) return;
      var entry = latestReport.unpressedFiles[fileSelect.value];
      var fns = entry ? Object.keys(entry.functions) : [];
      var htmlOpts = ['<option value="__combined__">[combined file]</option>'];
      for (var i = 0; i < fns.length; i++) {
        var f = fns[i];
        htmlOpts.push('<option value="' + escapeHtmlAttr(f) + '">' + escapeHtmlAttr(f) + "</option>");
      }
      fnSelect.innerHTML = htmlOpts.join("");
      updateCodePreview();
    }

    function updateCodePreview() {
      if (!latestReport) return;
      var entry = latestReport.unpressedFiles[fileSelect.value];
      if (!entry) return;
      codePreview.textContent =
        fnSelect.value === "__combined__"
          ? entry.combinedSource
          : entry.functions[fnSelect.value] || entry.combinedSource;
    }

    function syncSelectors() {
      if (!latestReport) return;
      var keys = Object.keys(latestReport.unpressedFiles);
      var opts = [];
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        opts.push('<option value="' + escapeHtmlAttr(k) + '">' + escapeHtmlAttr(k) + "</option>");
      }
      fileSelect.innerHTML = opts.join("");
      syncFunctionsForSelectedFile();
    }

    function triggerUnpressAll() {
      var src =
        typeof getHierarchySource === "function"
          ? getHierarchySource()
          : getHierarchySource;
      latestReport = unpressHierarchy(src, options);
      summaryEl.textContent = latestReport.totalUnpressedUnits + " units unpressed";
      syncSelectors();
    }

    btn.addEventListener("click", function () {
      drawer.classList.toggle("open");
      if (drawer.classList.contains("open") && !latestReport) {
        triggerUnpressAll();
      }
    });

    drawer.querySelector("#jpBtnUnpressAll").addEventListener("click", triggerUnpressAll);
    fileSelect.addEventListener("change", syncFunctionsForSelectedFile);
    fnSelect.addEventListener("change", updateCodePreview);

    drawer.querySelector("#jpBtnRunUnpressed").addEventListener("click", function () {
      if (!latestReport) triggerUnpressAll();
      var chosenFn = fnSelect.value === "__combined__" ? null : fnSelect.value;
      runUnpressedInspection(latestReport, fileSelect.value, chosenFn)
        .then(function (result) {
          runOutput.textContent = JSON.stringify(result, null, 2);
        })
        .catch(function (err) {
          runOutput.textContent = "Error: " + err.message;
        });
    });

    return {
      button: btn,
      drawer: drawer,
      unpressAll: triggerUnpressAll,
      getReport: function () {
        return latestReport;
      }
    };
  }

  return {
    unpressHierarchy: unpressHierarchy,
    runUnpressedInspection: runUnpressedInspection,
    mountDecompressHamburger: mountDecompressHamburger
  };
});
