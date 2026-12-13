// runtime.js
import {
  compressBlock,
  decompressBlock,
  parseDoublePackedFile,
  indexFilesToDoublePack,
  generateProjectIndexHtml,
} from "./codec.js";

export class DoublePackRuntime {
  constructor(options = {}) {
    this.compress = options.compress || compressBlock;
    this.decompress = options.decompress || decompressBlock;

    this.files = new Map();
    this.globals = { ...(options.globals || {}) };

    this.compressedStack = this.compress(JSON.stringify([]));
    this.stackMarker = {
      depth: 0,
      topFrame: null,
      lastAction: "INIT",
    };

    this.activeFunctionBuffer = null;
    this.traceLog = [];
    this.generatedProject = null;
  }

  recordTrace(event, detail = {}) {
    this.traceLog.push({
      ts: new Date().toISOString(),
      event,
      stackDepth: this.stackMarker.depth,
      ...detail,
    });
  }

  registerPackedFile(packedFileText) {
    const parsed = parseDoublePackedFile(packedFileText);
    this.files.set(parsed.fileId, parsed);
    this.recordTrace("FILE_REGISTERED", {
      fileId: parsed.fileId,
      fns: Array.from(parsed.fns.keys()),
    });
    return parsed;
  }

  /**
   * Indexes and packs incoming .js / .html / text files, registers them in this
   * runtime, and builds a new project file map including a generated index.html
   * with jumpForward, jumpBack, and runFullDemoSequence wired in.
   */
  convertFolderToProject(inputFiles, options = {}) {
    const title = options.title || "Indexed Double-Pack Project";
    const indexed = indexFilesToDoublePack(inputFiles, this.compress);

    for (const pf of indexed.packedFiles) {
      this.registerPackedFile(pf.packedText);
    }

    const generatedIndexHtml = generateProjectIndexHtml(indexed, title);

    const projectFiles = {
      "index.html": generatedIndexHtml,
    };

    for (const pf of indexed.packedFiles) {
      projectFiles[`packed/${pf.fileId}.dp.txt`] = pf.packedText;
    }

    projectFiles["project-index.json"] = JSON.stringify(indexed.index, null, 2);

    this.generatedProject = {
      title,
      index: indexed.index,
      files: projectFiles,
    };

    this.recordTrace("FOLDER_CONVERTED_AND_INDEXED", {
      fileCount: indexed.fileCount,
      insertedFiles: Object.keys(projectFiles),
    });

    return this.generatedProject;
  }

  listFiles() {
    return Array.from(this.files.values()).map((f) => ({
      fileId: f.fileId,
      fns: Array.from(f.fns.keys()),
    }));
  }

  readDecompressedStack() {
    const rawJson = this.decompress(this.compressedStack);
    if (!rawJson) return [];
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  }

  writeCompressedStack(frames, lastAction = "STACK_UPDATE") {
    this.compressedStack = this.compress(JSON.stringify(frames));
    const top = frames.length > 0 ? frames[frames.length - 1] : null;
    this.stackMarker = {
      depth: frames.length,
      topFrame: top
        ? {
            fileId: top.fileId,
            fnName: top.fnName,
            returnFile: top.returnFile,
            returnFn: top.returnFn,
          }
        : null,
      lastAction,
    };
  }

  unpackFunctionOnly(fileId, fnName) {
    const file = this.files.get(fileId);
    if (!file) {
      throw new Error(`Packed file not found: "${fileId}"`);
    }
    const packedFnBody = file.fns.get(fnName);
    if (packedFnBody === undefined) {
      throw new Error(`Function "${fnName}" not found in file "${fileId}"`);
    }

    this.disposeActiveFunction();
    const unpackedBody = this.decompress(packedFnBody);
    this.activeFunctionBuffer = unpackedBody;

    this.recordTrace("FN_UNPACKED", {
      fileId,
      fnName,
      unpackedChars: unpackedBody.length,
    });

    return unpackedBody;
  }

  disposeActiveFunction() {
    if (this.activeFunctionBuffer !== null) {
      this.activeFunctionBuffer = "";
      this.activeFunctionBuffer = null;
      this.recordTrace("FN_DISPOSED");
    }
  }

  async jumpForward(targetFile, targetFn, options = {}) {
    const {
      args = {},
      returnFile = null,
      returnFn = null,
      executor,
    } = options;

    const frames = this.readDecompressedStack();
    if (returnFile && returnFn) {
      frames.push({
        fileId: this.stackMarker.topFrame?.fileId || targetFile,
        fnName: this.stackMarker.topFrame?.fnName || targetFn,
        returnFile,
        returnFn,
        savedArgs: args,
      });
      this.writeCompressedStack(frames, `PUSH_FOR_JUMP:${targetFile}:${targetFn}`);
    }

    return this.executeAt(targetFile, targetFn, args, executor);
  }

  async jumpBack(returnPayload = {}, executor = null) {
    const frames = this.readDecompressedStack();
    if (frames.length === 0) {
      this.recordTrace("JUMP_BACK_EMPTY_STACK");
      return { returned: false, reason: "Stack is empty", payload: returnPayload };
    }

    const poppedFrame = frames.pop();
    this.writeCompressedStack(
      frames,
      `POP_TO:${poppedFrame.returnFile}:${poppedFrame.returnFn}`
    );

    this.recordTrace("JUMP_BACK", {
      fromFile: poppedFrame.fileId,
      fromFn: poppedFrame.fnName,
      toFile: poppedFrame.returnFile,
      toFn: poppedFrame.returnFn,
    });

    const mergedArgs = {
      ...(poppedFrame.savedArgs || {}),
      returnedFrom: {
        fileId: poppedFrame.fileId,
        fnName: poppedFrame.fnName,
      },
      returnPayload,
    };

    return this.executeAt(
      poppedFrame.returnFile,
      poppedFrame.returnFn,
      mergedArgs,
      executor
    );
  }

  async executeAt(fileId, fnName, args = {}, customExecutor = null) {
    const sourceText = this.unpackFunctionOnly(fileId, fnName);

    const api = {
      fileId,
      fnName,
      args,
      globals: this.globals,
      stackMarker: () => ({ ...this.stackMarker }),
      peekStack: () => this.readDecompressedStack(),
      jumpForward: (nextFile, nextFn, nextArgs = {}) =>
        this.jumpForward(nextFile, nextFn, {
          args: nextArgs,
          returnFile: fileId,
          returnFn: fnName,
          executor: customExecutor,
        }),
      jumpBack: (payload = {}) => this.jumpBack(payload, customExecutor),
    };

    try {
      let result;
      if (typeof customExecutor === "function") {
        result = await customExecutor({ fileId, fnName, sourceText, api });
      } else {
        const fn = new Function("api", `"use strict";\n${sourceText}`);
        result = await fn(api);
      }

      if (result && result.globalsPatch && typeof result.globalsPatch === "object") {
        Object.assign(this.globals, result.globalsPatch);
      }

      if (result && result.returnBack) {
        return await this.jumpBack(result.returnPayload ?? result.output ?? {}, customExecutor);
      }

      if (result && result.nextJump && result.nextJump.fileId && result.nextJump.fnName) {
        return await this.jumpForward(
          result.nextJump.fileId,
          result.nextJump.fnName,
          {
            args: result.nextJump.args || {},
            returnFile: result.nextJump.returnFile ?? fileId,
            returnFn: result.nextJump.returnFn ?? fnName,
            executor: customExecutor,
          }
        );
      }

      return {
        fileId,
        fnName,
        output: result?.output ?? result,
        globals: { ...this.globals },
        stackMarker: { ...this.stackMarker },
      };
    } finally {
      this.disposeActiveFunction();
    }
  }

  attachBrowserJumpListeners(target = typeof window !== "undefined" ? window : null) {
    if (!target || typeof target.addEventListener !== "function") return;

    target.addEventListener("dp:jump-forward", async (ev) => {
      const detail = ev.detail || {};
      if (detail.fileId && detail.fnName) {
        await this.jumpForward(detail.fileId, detail.fnName, detail);
      }
    });

    target.addEventListener("dp:jump-back", async (ev) => {
      const detail = ev.detail || {};
      await this.jumpBack(detail.payload || {});
    });
  }
}
