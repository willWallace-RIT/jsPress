// demo-mist/gear-room.js
import { buildDoublePackedFile } from "../codec.js";

export const GEAR_ROOM_PACKED = buildDoublePackedFile("mist_gear_room", {
  roomScan: `
    const view = "Brass gears and a sliding sluice gate sit inside the rotunda.";
    return {
      output: view,
      nextJump: {
        fileId: "mist_gear_room",
        fnName: "alignGears",
        args: { step: 1 }
      }
    };
  `,
  alignGears: `
    api.globals.gearsAligned = true;
    const status = "Gears locked into alignment; jumping back along compressed stack.";
    return {
      output: status,
      returnBack: true,
      returnPayload: { gearsAligned: true, stepCompleted: api.args.step || 1 }
    };
  `,
});
