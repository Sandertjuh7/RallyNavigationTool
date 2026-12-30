export function waypointLabel(index: number, count: number): string {
  if (index === 0) return 'Start';
  if (index === count - 1) return 'Finish';
  return `Checkpoint ${index}`;
}

export function waypointMarker(index: number, count: number): string {
  if (index === 0) return 'S';
  if (index === count - 1) return 'F';
  return String(index);
}
