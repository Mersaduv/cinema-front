/**
 * Pre-serialized hot-path frames — avoids JSON.stringify on every D-pad press.
 */
export const WIRE_UP = '{"type":"dpad","dir":"up"}';
export const WIRE_DOWN = '{"type":"dpad","dir":"down"}';
export const WIRE_LEFT = '{"type":"dpad","dir":"left"}';
export const WIRE_RIGHT = '{"type":"dpad","dir":"right"}';
export const WIRE_SELECT = '{"type":"select"}';
export const WIRE_BACK = '{"type":"back"}';
export const WIRE_HOME = '{"type":"home"}';
export const WIRE_PING = '{"type":"ping"}';

export function wireDpad(dir: "up" | "down" | "left" | "right"): string {
  switch (dir) {
    case "up":
      return WIRE_UP;
    case "down":
      return WIRE_DOWN;
    case "left":
      return WIRE_LEFT;
    case "right":
      return WIRE_RIGHT;
  }
}
