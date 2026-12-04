export function isFoodSafeToHandle(status: string, consumeBy: Date, now = new Date()) {
  const active = ["OPEN", "MATCHED", "CLAIMED", "PICKED_UP"].includes(status);
  return active && consumeBy.getTime() > now.getTime();
}
