export const recordings = [
  { id: 'archive-01', duration: 14616006500 },
  { id: 'archive-02', duration: 15546906100 },
  { id: 'archive-03', duration: 17199255475 },
  { id: 'archive-04', duration: 12944509350 },
  { id: 'archive-05', duration: 20497919975 },
  { id: 'archive-06', duration: 5595010575 },
];

export const cycleDuration = recordings.reduce((sum, file) => sum + file.duration, 0);
export const epoch = Date.UTC(2026, 11, 3);

function shuffled(cycle) {
  const order = [...recordings];
  let seed = (cycle ^ 0x52ad786b) >>> 0;
  for (let i = order.length - 1; i > 0; i--) {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), seed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    const j = Math.floor(((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296 * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export function broadcastOrder(cycle) {
  const order = shuffled(cycle);
  // Leave the final slot fixed so adjacent cycles can be resolved independently.
  if (order[0] === shuffled(cycle - 1).at(-1)) {
    [order[0], order[1]] = [order[1], order[0]];
  }
  return order;
}

export function broadcastAt(unixMilliseconds) {
  const elapsed = Math.floor((unixMilliseconds - epoch) * 1000);
  const cycle = Math.floor(elapsed / cycleDuration);
  let offset = elapsed - cycle * cycleDuration;
  const order = broadcastOrder(cycle);
  for (const [slot, recording] of order.entries()) {
    if (offset < recording.duration) {
      return { recording, key: cycle + ':' + slot, seconds: offset / 1000000 };
    }
    offset -= recording.duration;
  }
}
