// The server refreshes alert timestamps on every poll. Only IDs identify new alerts.
export function collectAlerts(
  previous: Set<string> | null,
  ids: string[],
  read: Set<string>,
  enabled: boolean,
) {
  const seen = previous ?? new Set<string>();
  const fresh: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (previous && enabled && !read.has(id)) fresh.push(id);
  }
  return { seen, fresh };
}

// Short, high-output alert. Non-overlapping envelopes keep the peak below full scale.
export function playChime(context: AudioContext) {
  const start = context.currentTime + 0.02;
  for (const [frequency, offset, length] of [[784, 0, 0.31], [1046.5, 0.32, 0.62]]) {
    const at = start + offset;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.94, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.52, at + length * 0.48);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    tone.connect(gain).connect(context.destination);
    tone.start(at);
    tone.stop(at + length);
  }
}
