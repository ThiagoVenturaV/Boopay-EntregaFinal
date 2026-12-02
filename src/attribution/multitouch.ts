export interface Touch {
  tenantId: string;
  conversionId: string;
  channel: string;
  at: string;
  revenueCents: number;
}

export interface AttributionSlice {
  channel: string;
  creditCents: number;
  model: 'first_touch' | 'last_touch' | 'linear';
}

export function attributeTouches(touches: Touch[], tenantId: string, model: 'first_touch' | 'last_touch' | 'linear'): AttributionSlice[] {
  const scoped = touches
    .filter(touch => touch.tenantId === tenantId)
    .sort((a, b) => a.at.localeCompare(b.at) || a.channel.localeCompare(b.channel));
  const byConversion = new Map<string, Touch[]>();
  for (const touch of scoped) {
    const list = byConversion.get(touch.conversionId) || [];
    list.push(touch);
    byConversion.set(touch.conversionId, list);
  }
  const credit = new Map<string, number>();
  for (const path of byConversion.values()) {
    if (path.length === 0) continue;
    const revenue = path[path.length - 1].revenueCents;
    if (model === 'last_touch' || model === 'first_touch') {
      const chosen = model === 'first_touch' ? path[0] : path[path.length - 1];
      credit.set(chosen.channel, (credit.get(chosen.channel) || 0) + revenue);
    } else {
      const share = Math.floor(revenue / path.length);
      let remainder = revenue - share * path.length;
      for (const touch of path) {
        const extra = remainder > 0 ? 1 : 0;
        remainder -= extra;
        credit.set(touch.channel, (credit.get(touch.channel) || 0) + share + extra);
      }
    }
  }
  return [...credit.entries()]
    .map(([channel, creditCents]) => ({ channel, creditCents, model }))
    .sort((a, b) => a.channel.localeCompare(b.channel));
}
