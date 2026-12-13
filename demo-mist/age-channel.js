// demo-mist/age-channel.js
import { buildDoublePackedFile } from "../codec.js";

export const AGE_CHANNEL_PACKED = buildDoublePackedFile("mist_age_channel", {
  channelEntry: `
    api.globals.currentAge = "Channel";
    api.globals.visits = (api.globals.visits || 0) + 1;
    const note = "Dockside wind hums across the linking stone.";
    if (api.args.autoJumpToGear) {
      return {
        output: note,
        nextJump: {
          fileId: "mist_gear_room",
          fnName: "roomScan",
          args: { fromAge: "Channel" }
        }
      };
    }
    return { output: note };
  `,
  bookInspect: `
    const summary = "Linking book inspected; returning to caller via compressed stack.";
    return {
      output: summary,
      returnBack: true,
      returnPayload: { bookChecked: true, age: api.globals.currentAge }
    };
  `,
});
