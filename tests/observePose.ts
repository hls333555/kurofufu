import { FufuRenderer2D } from '../src/fufuRenderer';
import type { FufuPose } from '../src/fufuMotion';

declare global {
  interface Window {
    lastDesktopPose: FufuPose | undefined;
    desktopFrames: number | undefined;
  }
}

// Record the pose that the desktop app actually hands to its renderer.
const draw = FufuRenderer2D.prototype.draw;
FufuRenderer2D.prototype.draw = function (...args) {
  const pointerGaze = draw.apply(this, args);
  if (args[0].canvas.id === 'pet-canvas') {
    window.lastDesktopPose = args[1];
    window.desktopFrames = (window.desktopFrames ?? 0) + 1;
  }
  return pointerGaze;
};
