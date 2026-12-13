// demo-mist/index.js
import { AGE_CHANNEL_PACKED } from "./age-channel.js";
import { GEAR_ROOM_PACKED } from "./gear-room.js";

export const DEMO_MIST_FILES = [
  { path: "demo-mist/age-channel.js", packedText: AGE_CHANNEL_PACKED },
  { path: "demo-mist/gear-room.js", packedText: GEAR_ROOM_PACKED },
];

export function registerDemoMyst(runtime) {
  for (const item of DEMO_MIST_FILES) {
    runtime.registerPackedFile(item.packedText);
  }
  return DEMO_MIST_FILES.map((f) => f.path);
}

/**
 * Main jump entry into the multi-file demo-mist set:
 * 1. Registers both double-packed files in demo-mist/
 * 2. Jumps into mist_age_channel -> channelEntry
 * 3. Jumps forward into mist_gear_room -> roomScan -> alignGears
 * 4. Jumps back through the compressed stack to report completion
 */
export async function runDemoMystSequence(runtime, onStep) {
  registerDemoMyst(runtime);

  const step1 = await runtime.jumpForward("mist_age_channel", "channelEntry", {
    args: { autoJumpToGear: true },
    returnFile: "mist_age_channel",
    returnFn: "bookInspect",
  });
  if (onStep) onStep("jumpForward -> mist_age_channel:channelEntry -> mist_gear_room", step1);

  const step2 = await runtime.jumpBack({
    sequenceNote: "Returned after gear room alignment",
  });
  if (onStep) onStep("jumpBack -> compressed stack popped", step2);

  return {
    step1,
    step2,
    globals: { ...runtime.globals },
    stackMarker: { ...runtime.stackMarker },
  };
}
