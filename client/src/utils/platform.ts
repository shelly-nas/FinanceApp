/**
 * iOS (including iPadOS, which reports itself as a Mac with a touch screen).
 * There the swipeable drawer skips its backdrop transition, which stutters on
 * low-end devices, and its "discovery" peek, which clashes with the edge swipe.
 */
export function isIOS(userAgent: string, maxTouchPoints = 0): boolean {
  if (/iPad|iPhone|iPod/.test(userAgent)) return true;
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

export const runningOnIOS =
  typeof navigator !== 'undefined' && isIOS(navigator.userAgent, navigator.maxTouchPoints);
